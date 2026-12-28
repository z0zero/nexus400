"""One psql process that keeps a single database session for the whole load."""
import csv
import subprocess
import tempfile

END = "nexus400-end-of-answer"
CHUNK_ROWS = 500_000  # Bounds the queue of foreign key checks the database keeps for one COPY.


class DatabaseError(Exception):
    pass


class Session:
    """Statements run in order. The first error ends psql and raises DatabaseError with the message of the database."""

    def __init__(self, command, arguments):
        self.errors = tempfile.TemporaryFile("w+", encoding="utf-8")
        options = ["--no-psqlrc", "--quiet", "--csv", "--tuples-only", "--set=ON_ERROR_STOP=1", *arguments]
        try:
            self.process = subprocess.Popen([*command, *options], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.errors)
        except OSError as problem:
            raise DatabaseError(f"{command[0]} cannot be started: {problem}") from problem

    def __enter__(self):
        return self

    def __exit__(self, *_):
        """Without a commit the database rolls the open transaction back."""
        if self.process.poll() is None:
            try:
                self.process.stdin.close()
            except BrokenPipeError:
                pass
            self.process.wait()
        self.process.stdout.close()
        self.errors.close()

    def run(self, statement):
        """Runs statements and returns the rows of all results as lists of text. An empty text is null."""
        self._write(f"{statement.rstrip().rstrip(';')};\nselect '{END}';\n".encode())
        self._flush()
        lines = []
        for line in self.process.stdout:
            text = line.decode()
            if text.rstrip("\r\n") == END:
                return list(csv.reader(lines))
            lines.append(text)
        raise self._failure()

    def value(self, statement):
        return self.run(statement)[0][0]

    def copy(self, table, columns, lines, suffix=b""):
        """Streams CSV lines into a table and returns their number. suffix is added to every line."""
        head = f"copy {table} ({', '.join(columns)}) from stdin with (format csv);\n".encode()
        rows = 0
        for line in lines:
            if rows % CHUNK_ROWS == 0:
                self._write(b"\\.\n" + head if rows else head)
            self._write(line[:-1] + suffix + b"\n" if suffix else line)
            rows += 1
        if rows:
            self._write(b"\\.\n")
        return rows

    def _write(self, data):
        try:
            self.process.stdin.write(data)
        except BrokenPipeError:
            raise self._failure() from None

    def _flush(self):
        try:
            self.process.stdin.flush()
        except BrokenPipeError:
            raise self._failure() from None

    def _failure(self):
        self.process.wait()
        self.errors.seek(0)
        return DatabaseError(self.errors.read().strip() or f"psql ended with code {self.process.returncode}")


def quoted(value):
    return "'" + str(value).replace("'", "''") + "'"
