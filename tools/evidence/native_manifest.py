#!/usr/bin/env python3
"""Describes and checks captures from a real IBM i in evidence/native.

  native_manifest.py write DIRECTORY   writes DIRECTORY/manifest.json
  native_manifest.py check             checks every directory of evidence/native

The manifest never states more than its files show: each claim is derived from the text of a file,
and the check derives it again. native/ibmi/evidence/README.md says how the files are captured.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAPTURES = ROOT / 'evidence' / 'native'
SCENARIOS = ROOT / 'contracts' / 'fixtures' / 'scenarios'
MANIFEST = 'manifest.json'
STAMP = re.compile(r'\d{8}T\d{6}Z')
BUILD_ID = re.compile(r"[A-Z0-9_]{1,10}/NXBUILD\).*\('([A-Za-z0-9._-]{1,40})' \(\*CHAR 40\)\)")


def tap_passed(text):
    """True for a complete TAP report with at least one test and no failure."""
    lines = [line.strip() for line in text.splitlines()]
    tests = [line for line in lines if re.match(r'(not )?ok \d+\b', line)]
    plans = [int(m[1]) for m in (re.fullmatch(r'1\.\.(\d+)', line) for line in lines) if m]
    return (bool(tests) and plans == [len(tests)] and all(line.startswith('ok ') for line in tests)
            and not any(line.startswith('Bail out!') for line in lines))


def all_scenarios_passed(text):
    ids = {path.name[:6] for path in SCENARIOS.glob('SC-*.json')}
    reported = set(re.findall(r'^\s*ok \d+ - (SC-\d{3})\b', text, re.M))
    return tap_passed(text) and bool(ids) and ids <= reported


# File, claim, and the test that the text of the file has to pass.
CLAIMS = (
    ('system.txt', 'The commands ran on IBM i', lambda t: re.search(r'^OS400 ', t, re.M) is not None),
    ('spike.txt', 'The SQL precompiler, the binder and commitment control work',
     lambda t: 'NXSPIKE passed: one row committed, one row rolled back' in t),
    ('build.txt', 'Every object compiles and binds', lambda t: 'Nexus400 was built in' in t),
    ('rules.txt', 'The rule modules agree with the vectors', tap_passed),
    ('test.txt', 'Every scenario, the tests with several jobs and the interruption test pass',
     all_scenarios_passed),
)


def describe(directory):
    files = sorted(p for p in directory.rglob('*') if p.is_file() and p != directory / MANIFEST)
    texts = {p.relative_to(directory).as_posix(): p.read_bytes() for p in files}

    def result(name, passed):
        if name not in texts:
            return 'missing'
        return 'passed' if passed(texts[name].decode('utf-8', 'replace')) else 'failed'

    build = BUILD_ID.search(texts.get('build.txt', b'').decode('utf-8', 'replace'))
    return {
        'format': 1,
        'capturedAt': directory.name,
        'commit': build[1] if build else None,
        'claims': [{'claim': claim, 'file': name, 'result': result(name, passed)} for name, claim, passed in CLAIMS],
        'files': [{'name': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
                  for name, data in texts.items()],
    }


def write(directory):
    if not STAMP.fullmatch(directory.name):
        sys.exit(f'{directory}: the name must be the UTC time of the capture, such as 20260130T080000Z')
    if not directory.is_dir():
        sys.exit(f'{directory} is not a directory')
    manifest = describe(directory)
    (directory / MANIFEST).write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    for claim in manifest['claims']:
        print(f"{claim['result']:8} {claim['claim']} ({claim['file']})")


def check():
    directories = sorted(p for p in CAPTURES.glob('*') if p.is_dir()) if CAPTURES.is_dir() else []
    wrong = 0
    for directory in directories:
        path = directory / MANIFEST
        stored = json.loads(path.read_text(encoding='utf-8')) if path.is_file() else None
        if not STAMP.fullmatch(directory.name) or stored != describe(directory):
            print(f'{directory.relative_to(ROOT)}: the manifest is missing or does not describe the files')
            wrong += 1
    if not directories:
        print('No capture from a real system: NATIVE VERIFICATION PENDING')
    else:
        print(f'{len(directories)} captures, {wrong} with a wrong manifest')
    return 1 if wrong else 0


if __name__ == '__main__':
    if sys.argv[1:] == ['check']:
        sys.exit(check())
    if len(sys.argv) == 3 and sys.argv[1] == 'write':
        write(Path(sys.argv[2]).resolve())
        sys.exit(0)
    sys.exit(__doc__)
