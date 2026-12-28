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
        self.last_numbers = {}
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
            found, header = measure(path)
            for what, value in found.items():
                self.findings.compare("FILES", f"{path.name} {what}", value, listed[path.name][what])
            if header != ",".join(column["name"] for column in self.tables[name]["columns"]):
                self.findings.add("FILES", f"{path.name} has another header than columns.json")
                usable = False
        for name in sorted(set(listed) - {f"{table}.csv" for table in self.tables}):
            self.findings.add("FILES", f"{name} is not in columns.json")
        return usable

    def rows(self, name):
        """Rows as lists of texts, in file order. Checks the number of fields, required fields and the order of the rows.

        Identifiers such as AP1, AP2 must not have a gap. last_numbers holds the last one of each kind that was read.
        """
        columns = self.tables[name]["columns"]
        names, width = [column["name"] for column in columns], len(columns)
        required = [index for index, column in enumerate(columns) if not column.get("nullable")]
        order = [names.index(column) for column in self.tables[name]["order"]]
        numeric, previous = [columns[index]["type"] in ("int", "bigint") for index in order], None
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
                if order:
                    key = [int(row[index]) if number else number_of(row[index]) for index, number in zip(order, numeric)]
                    if previous is not None and key <= previous:
                        self.findings.add("FILES", f"{name}.csv line {reader.line_num} is out of order")
                    previous = key
                    if len(order) == 1 and NUMBERED.fullmatch(row[order[0]]):
                        self._count(name, row[order[0]])
                yield row

    def _count(self, name, identifier):
        series, number = identifier[:2], int(identifier[2:])
        if number > self.last_numbers.get(series, 0) + 1:
            self.findings.add("COUNTS", f"{name}.csv has a gap before {identifier}")
        self.last_numbers[series] = max(number, self.last_numbers.get(series, 0))

    def records(self, name):
        """Rows as dictionaries, for the smaller tables."""
        names = [column["name"] for column in self.tables[name]["columns"]]
        return (dict(zip(names, row)) for row in self.rows(name))


def measure(path):
    """Rows, bytes and digest of a file, and its header."""
    digest, size, lines, first = hashlib.sha256(), 0, 0, b""
    with path.open("rb") as file:
        while block := file.read(1 << 20):
            first = first or block.split(b"\n", 1)[0]
            digest.update(block)
            size += len(block)
            lines += block.count(b"\n")
    return {"rows": lines - 1, "bytes": size, "sha256": digest.hexdigest()}, first.decode("utf-8", "replace")


class Cursor:
    """The rows of one table, taken in step with the journals. peek and take return None at the end."""

    def __init__(self, rows):
        self.rows, self.head = rows, next(rows, None)

    def peek(self):
        return self.head

    def take(self):
        row, self.head = self.head, next(self.rows, None)
        return row
