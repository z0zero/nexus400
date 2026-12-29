"""The result file of a run. Everything in it is read from the system or counted by the script, never typed."""
import hashlib
import json
import os
import platform
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from sandbox import ROOT, TESTED, output

DIRECTORY = ROOT / 'evidence' / 'reference'
TOTALS = {'journals whose debits and credits differ': """
              select count(*) from (select journal_no from journal_line group by journal_no, branch_code, currency
              having sum(case dr_cr when 'D' then amount else -amount end) <> 0) unbalanced""",
          'accounts whose balance differs from the sum of their lines': """
              select count(*) from account a left join (select account_no, sum(case dr_cr when 'C' then amount else -amount end) as total
              from journal_line where account_no is not null group by account_no) l using (account_no)
              where a.control_gl not like '1%' and a.ledger_balance <> coalesce(l.total, 0)
                 or a.control_gl like '1%' and a.ledger_balance <> -coalesce(l.total, 0)""",
          'request keys with two journals of one kind': """
              select count(*) from (select request_key from journal where request_key is not null and maker <> 'BATCH'
              group by maker, request_key, txn_code having count(*) > 1) repeated"""}


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def load():
    return [round(value, 2) for value in os.getloadavg()]


def digest_of(paths):
    """One digest over names and contents of the files that git tracks below the paths, the same as digestOf in record.mjs."""
    files = sorted(name for name in output('git', 'ls-files', '-z', '--', *paths).split('\0') if name and (ROOT / name).is_file())
    lines = (f'{hashlib.sha256((ROOT / name).read_bytes()).hexdigest()}  {name}\n' for name in files)
    return hashlib.sha256(''.join(lines).encode()).hexdigest()


def tested(paths):
    """What a run is about. As soon as one of these files changes, index.mjs asks for another run."""
    return {'digests': {'contracts': digest_of(['contracts']), 'sources': digest_of(paths)}, 'sources': list(paths)}


def hardware():
    memory = re.search(r'MemTotal:\s+(\d+) kB', Path('/proc/meminfo').read_text())
    processor = re.search(r'model name\s*:\s*(.+)', Path('/proc/cpuinfo').read_text())
    return {'processors': os.cpu_count(), 'model': processor[1] if processor else platform.machine(),
            'memoryMiB': int(memory[1]) // 1024, 'kernel': platform.release()}


class Evidence:

    def __init__(self, name, bank):
        self.name = name
        self.bank = bank
        self.checks = []
        self.observed = {}
        self.tested = tested(TESTED)
        self.started = now()
        self.load_before = load()

    def check(self, statement, expected, actual):
        passed = expected == actual
        self.checks.append({'check': statement, 'expected': expected, 'actual': actual, 'passed': passed})
        print(f"{'ok    ' if passed else 'FAILED'} {statement}: {actual}", flush=True)

    def check_books(self, operator, when):
        """The control total of the bank and, independent of it, sums over the stored lines."""
        result = operator.command('reconcile', {})
        self.check(f'reconciliation {when}', 'COMPLETED, all PASS', '{}, {}'.format(result['status'], ', '.join(sorted(
            {'all PASS' if entry['result'] == 'PASS' else entry['check'] for entry in (result['result'] or {}).get('checks', [])}))))
        for statement, query in TOTALS.items():
            self.check(f'{statement} {when}', 0, self.bank.number(query))

    def versions(self, info):
        java = self.bank.compose('exec', '--no-TTY', 'server', 'java', '--version').splitlines()[0]
        return {'server': info['build']['version'], 'java': java,
                'springBoot': re.search(r'<artifactId>spring-boot-starter-parent</artifactId>\s*<version>([^<]+)',
                                        (ROOT / 'server' / 'pom.xml').read_text())[1],
                'database': f"{info['database']['product']} {info['database']['version']}",
                'docker': output('docker', 'version', '--format', '{{.Server.Version}}'), 'python': platform.python_version()}

    def save(self, client):
        """Writes the file and ends the process with an error when a check failed."""
        info = client.get('/api/v1/system/info')
        self.check('the server was built from the commit of this file', self.bank.commit, info['build']['commit'])
        passed = all(entry['passed'] for entry in self.checks)
        document = {
            'evidence': self.name, 'passed': passed, 'startedAt': self.started, 'finishedAt': now(), 'commit': self.bank.commit,
            **self.tested, 'executionMode': info['executionMode'], 'command': ' '.join(['python3', f'tools/evidence/{Path(sys.argv[0]).name}', *sys.argv[1:]]),
            'versions': self.versions(info), 'hardware': hardware(),
            'loadAverage': {'before': self.load_before, 'after': load()},
            'checks': self.checks, 'observed': self.observed}
        DIRECTORY.mkdir(parents=True, exist_ok=True)
        path = DIRECTORY / f'{self.name}.json'
        path.write_text(json.dumps(document, indent=2, ensure_ascii=False) + '\n')
        print(f"{'Passed' if passed else 'FAILED'}. Written to {path.relative_to(ROOT)}")
        sys.exit(0 if passed else 1)
