"""The mapping from CSV columns to a target schema, and its comparison with the live database."""
import json
from pathlib import Path

from nxverify.files import table_definitions

MAPPINGS = Path(__file__).resolve().parents[1] / "mapping"
# Accepted database types and the decimal places each type of columns.json needs.
POSTGRES_TYPES = {"text": (("character varying", "character", "text"), None), "int": (("smallint", "integer", "bigint"), None),
                  "bigint": (("bigint",), None), "money": (("numeric",), 2), "signed": (("numeric",), 2), "accrual": (("numeric",), 6),
                  "rate": (("numeric",), 6), "flag": (("boolean",), None), "date": (("date",), None),
                  "timestamp": (("timestamp with time zone",), None)}


class Mapping:
    def __init__(self, name):
        self.document = json.loads((MAPPINGS / f"{name}.json").read_text(encoding="utf-8"))
        self.schema, self.tables = self.document["schema"], self.document["tables"]
        self.definitions = table_definitions()
        listed = [table["name"] for table in self.tables]
        if sorted(listed) != sorted(self.definitions):
            raise ValueError(f"{name}.json and columns.json differ in {sorted(set(listed) ^ set(self.definitions))}")

    def target(self, table):
        return table.get("target", table["name"])

    def columns(self, table):
        """Target columns in the order of the CSV file, without the constants."""
        rename = table.get("rename", {})
        return [rename.get(column["name"], column["name"]) for column in self.definitions[table["name"]]["columns"]]

    def drift(self, live):
        """Differences to the live schema: {table: {column: (type, scale, nullable, has default or is generated)}}."""
        problems = []
        for table in self.tables:
            name = self.target(table)
            if name not in live:
                problems.append(f"table {name} does not exist")
                continue
            problems += [f"{name}.{problem}" for problem in self._column_drift(table, live[name])]
        known = {self.target(table) for table in self.tables} | set(self.document["not_loaded"])
        return problems + [f"table {name} is new: map it or list it under not_loaded" for name in sorted(set(live) - known)]

    def _column_drift(self, table, live):
        columns, constants, skipped = self.columns(table), table.get("constants", {}), table.get("not_loaded", {})
        for column, definition in zip(columns, self.definitions[table["name"]]["columns"]):
            if column not in live:
                yield f"{column} does not exist"
                continue
            data_type, scale, is_nullable, _ = live[column]
            accepted, places = POSTGRES_TYPES[definition["type"]]
            if data_type not in accepted or places is not None and (scale is None or scale < places):
                yield f"{column} is {data_type}{'' if scale is None else f' with {scale} places'}, the file holds {definition['type']}"
            if definition.get("nullable") and not is_nullable:
                yield f"{column} does not accept null, the file may hold it"
        for column in constants:
            if column not in live:
                yield f"{column} does not exist"
        for column, (_, _, is_nullable, has_default) in live.items():
            if column in columns or column in constants:
                continue
            if column not in skipped:
                yield f"{column} is new: map it or list it under not_loaded"
            elif not is_nullable and not has_default:
                yield f"{column} is not loaded but needs a value"
