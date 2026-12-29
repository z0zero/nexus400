"""Data sets shared by the tests. Each profile is generated once per run into a folder that is removed at the end."""
import atexit
import csv
import functools
import io
import json
import shutil
import sys
import tempfile
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1]
CONTRACTS = TOOL.parents[1] / "contracts"
if str(TOOL) not in sys.path:
    sys.path.insert(0, str(TOOL))

import generate  # noqa: E402
from nxverify.files import measure  # noqa: E402
from nxverify.verifier import Verifier  # noqa: E402

WORK = Path(tempfile.mkdtemp(prefix="nx-datagen-test-"))
atexit.register(shutil.rmtree, WORK, ignore_errors=True)


def run(main, *arguments):
    """Runs a command line entry point. Returns its code and its output."""
    text = io.StringIO()
    with redirect_stdout(text), redirect_stderr(text):
        try:
            code = main([str(argument) for argument in arguments])
        except SystemExit as end:
            code = end.code
    return code, text.getvalue()


@functools.cache
def data_set(profile, *options):
    """Folder with a generated profile. Tests must not change it."""
    folder = WORK / "-".join([profile, *(option.strip("-") for option in options)])
    code, text = run(generate.main, profile, "--out", folder, "--quiet", *options)
    if code:
        raise AssertionError(text)
    return folder


def manifest(folder):
    return json.loads((folder / "manifest.json").read_text(encoding="utf-8"))


def findings(folder):
    """The failed checks with their first messages."""
    found = Verifier(folder, CONTRACTS).run()
    return {name: found.examples[name] for name in found.failed}


def rows(folder, table):
    with (folder / f"{table}.csv").open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def changed_copy(folder, name, changes):
    """A copy with changed tables and a manifest whose sizes and digests fit again, so that only the content can give it away.

    changes: {table: function from the list of rows to a new list}.
    """
    copy = WORK / f"changed-{name}"
    shutil.copytree(folder, copy)
    document = manifest(copy)
    for table, change in changes.items():
        path, content = copy / f"{table}.csv", rows(copy, table)
        header = list(content[0])
        with path.open("w", encoding="utf-8", newline="") as file:
            writer = csv.DictWriter(file, header, lineterminator="\n")
            writer.writeheader()
            writer.writerows(change(content))
        entry = next(file for file in document["files"] if file["name"] == path.name)
        entry.update(measure(path)[0])
    (copy / "manifest.json").write_text(json.dumps(document), encoding="utf-8")
    return copy
