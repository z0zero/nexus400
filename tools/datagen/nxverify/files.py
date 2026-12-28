"""Reads the CSV files as a stream and checks them against the manifest and the column list."""
import csv
import hashlib
import json
import re
from pathlib import Path

COLUMNS = Path(__file__).resolve().parents[1] / "columns.json"
NUMBERED = re.compile(r"[A-Z]{2}\d+")


def table_definitions():
    return {table["name"]: table for table in json.loads(COLUMNS.read_text(encoding="utf-8"))["tables"]}


def number_of(identifier):
    """The number behind a two-letter prefix, so that AP10 follows AP9."""
    return int(identifier[2:]) if NUMBERED.fullmatch(identifier) else identifier


class DataSet:
    def __init__(self, folder, findings):
        self.folder, self.findings, self.tables = Path(folder), findings, table_definitions()
        self.manifest = json.loads((self.folder / "manifest.json").read_text(encoding="utf-8"))

    def check_files(self):
        """Returns False when the files are too damaged to be read."""
        listed, usable = {file["name"]: file for file in self.manifest["files"]}, True
        for name in self.tables:
            path = self.folder / f"{name}.csv"
            if path.name not in listed or not path.is_file():
                self.findings.add("FILES", f"{path.name} is missing")
                usable = False
                continue
            digest, size, lines, first = hashlib.sha256(), 0, 0, b""
            with path.open("rb") as file:
                while block := file.read(1 << 20):
                    first = first or block.split(b"\n", 1)[0]
                    digest.update(block)
                    size += len(block)
                    lines += block.count(b"\n")
            entry = listed[path.name]
            for what, found in (("rows", lines - 1), ("bytes", size), ("sha256", digest.hexdigest())):
                self.findings.compare("FILES", f"{path.name} {what}", found, entry[what])
            header = ",".join(column["name"] for column in self.tables[name]["columns"])
            if first.decode("utf-8", "replace") != header:
                self.findings.add("FILES", f"{path.name} has another header than columns.json")
                usable = False
        for name in sorted(set(listed) - {f"{table}.csv" for table in self.tables}):
            self.findings.add("FILES", f"{name} is not in columns.json")
        return usable

    def rows(self, name):
        """Rows as lists of texts, in file order. Checks the number of fields, required fields and the order of the keys."""
        columns = self.tables[name]["columns"]
        names = [column["name"] for column in columns]
        required = [index for index, column in enumerate(columns) if not column.get("nullable")]
        keys, width, previous = [names.index(column) for column in self.tables[name]["key"]], len(columns), None
        numeric = [columns[index]["type"] in ("int", "bigint") for index in keys]
        ordered = name not in ("branch", "currency", "gl_account", "txn_code", "product", "parameter", "app_user", "biller", "merchant",
                               "fx_rate")
        with (self.folder / f"{name}.csv").open(encoding="utf-8", newline="") as file:
            reader = csv.reader(file)
            next(reader)
            for row in reader:
                if len(row) != width:
                    self.findings.add("FILES", f"{name}.csv line {reader.line_num} has {len(row)} fields")
                    continue
                for index in required:
                    if not row[index]:
                        self.findings.add("FILES", f"{name}.csv line {reader.line_num} has no {names[index]}")
                if ordered:
                    key = [int(row[index]) if number else number_of(row[index]) for index, number in zip(keys, numeric)]
                    if previous is not None and key <= previous:
                        self.findings.add("FILES", f"{name}.csv line {reader.line_num} is out of order")
                    previous = key
                yield row

    def records(self, name):
        """Rows as dictionaries, for the smaller tables."""
        names = [column["name"] for column in self.tables[name]["columns"]]
        return (dict(zip(names, row)) for row in self.rows(name))
