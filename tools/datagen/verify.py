#!/usr/bin/env python3
"""Checks a generated data set from its CSV files alone. See README.md."""
import argparse
import sys
import time
from pathlib import Path

from nxverify.verifier import Verifier

DEFAULT_CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="folder with the CSV files and manifest.json")
    parser.add_argument("--contracts", type=Path, default=DEFAULT_CONTRACTS, help="contract folder")
    parser.add_argument("--progress", action="store_true", help="one line per business date")
    options = parser.parse_args(arguments)
    if not (options.folder / "manifest.json").is_file():
        print(f"{options.folder} holds no manifest.json.", file=sys.stderr)
        return 2
    started = time.monotonic()
    findings = Verifier(options.folder, options.contracts).run(print if options.progress else lambda text: None)
    print(findings.report())
    print(f"{'PASSED' if not findings.total else 'FAILED'} with {findings.total:,} findings in {time.monotonic() - started:.1f} s")
    return 1 if findings.total else 0


if __name__ == "__main__":
    sys.exit(main())
