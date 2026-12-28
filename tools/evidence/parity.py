#!/usr/bin/env python3
"""Runs every scenario of the contract in the image and compares the documents with the expected ones."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

from evidence import Evidence
from sandbox import ROOT, Client, Sandbox

FIXTURES = ROOT / 'contracts' / 'fixtures'


def content(path):
    """The document without the description of the engine that wrote it."""
    document = json.loads(path.read_text())
    return {name: value for name, value in document.items() if name != 'engine'}


def main():
    with Sandbox('parity') as bank, tempfile.TemporaryDirectory() as directory:
        evidence = Evidence('parity', bank)
        os.chmod(directory, 0o777)  # The server runs as a user of the image that has no account on this machine.
        run = subprocess.run(['docker', 'compose', '--project-name', bank.project, 'run', '--rm', '--volume', f'{directory}:/parity',
                              'server', '--nexus.parity.output-dir=/parity'], cwd=ROOT, env=bank.environment, stdout=subprocess.DEVNULL)
        evidence.check('exit code of the parity run', 0, run.returncode)
        summary = json.loads(Path(directory, 'summary.json').read_text())
        verdicts = {entry['scenario']: entry['verdict'] for entry in summary['scenarios']}
        expected = {path.stem: path for path in sorted((FIXTURES / 'expected').glob('SC-*.json'))}
        evidence.check('scenarios of the contract without a result', [],
                       sorted(path.stem for path in (FIXTURES / 'scenarios').glob('SC-*.json') if path.stem not in verdicts))
        evidence.check('scenarios that the server itself found different or could not run', [],
                       sorted(name for name, verdict in verdicts.items() if verdict != 'MATCH'))
        evidence.check('documents that differ from the expected ones when this script compares them', [],
                       [name for name, path in expected.items() if content(Path(directory, path.name)) != content(path)])
        evidence.observed = {'provenance': summary['provenance'], 'engine': summary['engine'], 'matching': list(verdicts.values()).count('MATCH'),
                             'scenarios': verdicts}
        evidence.save(Client(bank, 'AUDITOR01'))


if __name__ == '__main__':
    main()
