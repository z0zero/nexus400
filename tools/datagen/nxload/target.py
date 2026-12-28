"""The mapping from CSV columns to a target schema, and its comparison with that schema."""
import json
import re
from pathlib import Path

from nxverify.files import table_definitions

MAPPINGS = Path(__file__).resolve().parents[1] / "mapping"
PLACES = {"money": 2, "signed": 2, "accrual": 6, "rate": 6}


class Mapping:
    def __init__(self, name):
        self.document = json.loads((MAPPINGS / f"{name}.json").read_text(encoding="utf-8"))
        self.schema, self.tables, self.types = (self.document[key] for key in ("schema", "tables", "types"))
        self.definitions = table_definitions()
        listed = [table["name"] for table in self.tables] + list(self.document.get("from_seed", {}))
        if sorted(listed) != sorted(self.definitions):
            raise ValueError(f"{name}.json and columns.json differ in {sorted(set(listed) ^ set(self.definitions))}")

    def fields(self, table):
        """The loaded columns: (target column, position in the CSV row, definition). Without constants and derived columns."""
        rename, dropped = table.get("rename", {}), table.get("dropped", {})
        for position, column in enumerate(self.definitions[table["name"]]["columns"]):
            if column["name"] not in dropped:
                yield rename.get(column["name"], column["name"]), position, column

    def columns(self, table):
        return [target for target, _, _ in self.fields(table)]

    def drift(self, live):
        """Differences to a schema: {table: {column: (type, places, nullable, has default or is generated)}}."""
        problems = []
        for table in self.tables:
            name = table["name"]
            if name not in live:
                problems.append(f"table {name} does not exist")
                continue
            problems += [f"{name}.{problem}" for problem in self._column_drift(table, live[name])]
        known = set(self.definitions) | set(self.document["not_loaded"])
        return problems + [f"table {name} is new: map it or list it under not_loaded" for name in sorted(set(live) - known)]

    def _column_drift(self, table, live):
        filled = {**table.get("constants", {}), **table.get("derived", {})}
        for target, _, definition in self.fields(table):
            filled[target] = definition
            if target not in live:
                continue
            data_type, places, is_nullable, _ = live[target]
            kind = definition["type"]
            if data_type not in self.types[kind] or kind in PLACES and (places is None or places < PLACES[kind]):
                yield f"{target} is {data_type}{'' if places is None else f' with {places} places'}, the file holds {kind}"
            if definition.get("nullable") and not is_nullable:
                yield f"{target} does not accept null, the file may hold it"
        for column in filled:
            if column not in live:
                yield f"{column} does not exist"
        for column, (_, _, is_nullable, has_default) in live.items():
            if column in filled:
                continue
            if column not in table.get("not_loaded", {}):
                yield f"{column} is new: map it or list it under not_loaded"
            elif not is_nullable and not has_default:
                yield f"{column} is not loaded but needs a value"


TABLE = re.compile(r"create or replace table (\w+)[^(]*\((.*?)\n\)", re.DOTALL)
COLUMN = re.compile(r"(\w+)(?: for column \w+)? (varchar|char|clob|decimal|smallint|integer|bigint|date|timestamp)\b(?: ?\(([\d, ]+)\))?(.*)")


def schema_of_sources(folder):
    """Reads the tables of native/ibmi/qsqlsrc in the form drift expects. Constraints are not read."""
    live = {}
    for path in sorted(Path(folder).glob("*.table")):
        name, body = TABLE.search(path.read_text(encoding="utf-8")).groups()
        columns = live[name.lower()] = {}
        for line in body.splitlines():
            found = COLUMN.fullmatch(line.strip().rstrip(","))
            if found and not line.strip().startswith("constraint"):
                column, data_type, size, rest = found.groups()
                places = int(size.split(",")[1]) if size and "," in size else None
                columns[column] = data_type, places, "not null" not in rest, "default" in rest or "generated" in rest
    return live
