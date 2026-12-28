#!/usr/bin/env python3
"""Generates synthetic bank data as CSV files. See README.md."""
import argparse
import shutil
import sys
import time
from pathlib import Path

from nxdatagen.contract import DEFAULT_CONTRACTS
from nxdatagen.profiles import DEFAULT_SEED, PROFILES, profile
from nxdatagen.run import generate

OUT = Path(__file__).resolve().parent / "out"
NEEDS_CONFIRMATION = ("large", "stress")


def parse(arguments):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=[*PROFILES, "stress"])
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED, help="seed value of the random numbers (default %(default)s)")
    parser.add_argument("--out", type=Path, help="target folder (default tools/datagen/out/<profile>)")
    parser.add_argument("--customers", type=int, help="stress only")
    parser.add_argument("--accounts", type=int, help="stress only")
    parser.add_argument("--transactions", type=int, help="stress only: number of financial transactions")
    parser.add_argument("--open-tills", action="store_true", help="leave the tills of the open business date open")
    parser.add_argument("--contracts", type=Path, default=DEFAULT_CONTRACTS, help="contract folder")
    parser.add_argument("--yes", action="store_true", help="confirm the size of large and stress")
    parser.add_argument("--replace", action="store_true", help="overwrite an earlier data set in the target folder")
    parser.add_argument("--quiet", action="store_true", help="no progress lines")
    return parser.parse_args(arguments)


def size(count):
    return f"{count / 1e9:,.1f} GB" if count >= 1e9 else f"{count / 1e6:,.0f} MB"


def check_size(plan, folder, confirmed):
    """Says what the data set needs before anything is written. Returns False when the run must not start."""
    existing = next(path for path in (folder.resolve(), *folder.resolve().parents) if path.exists())
    free = shutil.disk_usage(existing).free
    print(f"{plan.name}: {plan.customers:,} customers, {plan.accounts:,} accounts, {plan.transactions:,} financial transactions")
    print(f"Needs about {size(plan.csv_bytes)} for the CSV files and {size(plan.database_bytes)} more in a database. "
          f"Free on this disk: {size(free)}.")
    if free < plan.csv_bytes * 11 // 10:
        print("Not enough free disk space.", file=sys.stderr)
        return False
    if plan.name in NEEDS_CONFIRMATION and not confirmed:
        print(f"The profile {plan.name} is big. Run again with --yes to confirm.", file=sys.stderr)
        return False
    return True


def prepare(folder, may_replace):
    """Creates the folder. Removes files only when they are an earlier data set."""
    folder.mkdir(parents=True, exist_ok=True)
    found = list(folder.iterdir())
    if not found:
        return True
    if not may_replace:
        print(f"{folder} is not empty. Use --replace to overwrite an earlier data set.", file=sys.stderr)
        return False
    foreign = [entry.name for entry in found if entry.name != "manifest.json" and entry.suffix not in (".csv", ".plan")]
    if foreign:
        print(f"{folder} holds other files, for example {foreign[0]}. Nothing was changed.", file=sys.stderr)
        return False
    for entry in found:
        entry.unlink()
    return True


def main(arguments=None):
    options = parse(arguments)
    folder = options.out or OUT / options.profile
    try:
        plan = profile(options.profile, options.seed, options.open_tills, (options.customers, options.accounts, options.transactions))
    except ValueError as problem:
        print(problem, file=sys.stderr)
        return 2
    if not check_size(plan, folder, options.yes) or not prepare(folder, options.replace):
        return 2
    started = time.monotonic()
    manifest = generate(plan, folder, options.contracts, (lambda text: None) if options.quiet else print)
    counts, written = manifest["counts"], sum(file["bytes"] for file in manifest["files"])
    rows = sum(file["rows"] for file in manifest["files"])
    print(f"{counts['financialTransactions']:,} financial transactions and {counts['technicalJournals']:,} technical journals, "
          f"{rows:,} rows, {written:,} bytes in {time.monotonic() - started:.1f} s")
    print(folder / "manifest.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
