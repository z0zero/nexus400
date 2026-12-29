"""CSV files with a running digest, and the manifest."""
import hashlib
import json
from pathlib import Path

COLUMNS = Path(__file__).resolve().parents[1] / "columns.json"
BUFFERED_ROWS = 5000


def table_definitions():
    return {table["name"]: table for table in json.loads(COLUMNS.read_text(encoding="utf-8"))["tables"]}


def quoted(text):
    """A CSV field. Quotes appear only where they are needed."""
    return '"' + text.replace('"', '""') + '"' if any(sign in text for sign in ',"') else text


class CsvFile:
    """Appends rows to one file. Rows are finished strings, because formatting is the hot path of the generator."""

    __slots__ = ("name", "rows", "bytes", "digest", "file", "buffer")

    def __init__(self, folder, name, columns):
        self.name, self.rows, self.bytes = f"{name}.csv", 0, 0
        self.digest, self.file, self.buffer = hashlib.sha256(), open(folder / f"{name}.csv", "wb"), []
        self._put(",".join(columns) + "\n")

    def line(self, text):
        """text holds the fields joined by commas and ends with a line feed."""
        self.buffer.append(text)
        self.rows += 1
        if len(self.buffer) >= BUFFERED_ROWS:
            self.flush()

    def lines(self, texts):
        self.buffer += texts
        self.rows += len(texts)
        if len(self.buffer) >= BUFFERED_ROWS:
            self.flush()

    def row(self, *fields):
        """A row of texts. None is null."""
        self.line(",".join("" if field is None else quoted(str(field)) for field in fields) + "\n")

    def flush(self):
        self._put("".join(self.buffer))
        self.buffer.clear()

    def _put(self, text):
        content = text.encode("utf-8")
        self.digest.update(content)
        self.bytes += len(content)
        self.file.write(content)

    def close(self):
        self.flush()
        self.file.close()
        return {"name": self.name, "rows": self.rows, "bytes": self.bytes, "sha256": self.digest.hexdigest()}


class Output:
    """One CSV file per table of columns.json."""

    def __init__(self, folder):
        self.folder = Path(folder)
        self.tables = {name: CsvFile(self.folder, name, [column["name"] for column in table["columns"]])
                       for name, table in table_definitions().items()}

    def __getitem__(self, name):
        return self.tables[name]

    def close(self):
        return [table.close() for table in self.tables.values()]

    def write_manifest(self, manifest):
        text = json.dumps(manifest, indent=1, sort_keys=True, ensure_ascii=True) + "\n"
        (self.folder / "manifest.json").write_bytes(text.encode("ascii"))
