#!/usr/bin/env python3
"""Follows one failed command from the request to the log, the audit trail, the metrics and the journal, and writes what the server said.

Usage: python3 tools/quality/walk.py            writes the section between the two markers of docs/observability.md
       python3 tools/quality/walk.py --print    prints it instead

Like the scripts of tools/evidence it builds the checked-out commit, starts a compose project of its own and removes it afterwards.
"""
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'evidence'))
from sandbox import Client, Sandbox  # noqa: E402  (the path is set above)

PAGE = ROOT / 'docs' / 'observability.md'
BEGIN, END = '<!-- walk: written by tools/quality/walk.py -->', '<!-- end of walk -->'
PAYLOAD = {'fromAccountNo': '001400000001', 'toAccountNo': '001400000002', 'amount': '500000'}
KEY = 'walk-0001-transfer'
AUDIT = """select json_build_object('audit_no', audit_no, 'user_id', user_id, 'operation', operation, 'request_key', request_key,
           'outcome', outcome, 'replayed', replayed, 'error_code', error_code, 'reference', reference, 'correlation_id', correlation_id)
           from audit_log where correlation_id = '{}'"""


class Page:
    """The section of the document. It holds what was sent and what came back, in this order, and nothing else is typed in."""

    def __init__(self):
        self.lines = []

    def text(self, *paragraphs):
        for paragraph in paragraphs:
            self.lines += [paragraph, '']

    def block(self, content, kind=''):
        self.lines += [f'```{kind}', content, '```', '']

    def json(self, value):
        self.block(json.dumps(value, indent=2, ensure_ascii=False), 'json')


def expect(statement, actual, expected):
    if actual != expected:
        raise SystemExit(f'{statement}: {actual!r} instead of {expected!r}')


def send(teller, correlation):
    return teller.authorised('POST', '/api/v1/commands/transfer-internal', PAYLOAD,
                             {'Idempotency-Key': KEY, 'X-Correlation-Id': correlation})


def request(correlation):
    return '\n'.join(['POST /api/v1/commands/transfer-internal', f'Idempotency-Key: {KEY}', f'X-Correlation-Id: {correlation}', '',
                      json.dumps(PAYLOAD)])


def log_of(bank, correlation):
    """The log lines of one request. Each is one JSON object."""
    entries = [json.loads(line) for line in bank.compose('logs', '--no-log-prefix', 'server').splitlines() if line.startswith('{')]
    return [entry for entry in entries if entry.get('correlationId') == correlation]


def samples(bank, name):
    return '\n'.join(line for line in bank.management('/actuator/prometheus')[1].splitlines()
                     if re.match(rf'{name}{{.*operation="TRANSFER_INTERNAL"', line))


def balance(teller):
    return teller.get('/api/v1/accounts/001400000001')['ledgerBalance']


def walk(bank, page):
    teller, administrator = Client(bank, 'TELLER01'), Client(bank, 'ADMIN01')
    before = balance(teller)

    page.text('### 1. The command fails', 'The administrator arms a fault point of the sandbox. It breaks the next command after its last '
              'statement and before its commit.')
    status, armed = administrator.authorised('POST', '/api/v1/sandbox/faults', {'point': 'BEFORE_COMMIT', 'remaining': 1})
    expect('arming', status, 200)
    page.block('POST /api/v1/sandbox/faults\n\n{"point": "BEFORE_COMMIT", "remaining": 1}')
    page.text('A teller transfers IDR 500,000. The caller chooses both identifiers.')
    page.block(request('walk-first'))
    status, failed = send(teller, 'walk-first')
    expect('the first answer', (status, failed['status'], failed['error']['symbol']), (500, 'FAILED', 'FAULT_INJECTED'))
    page.text(f'The answer has the HTTP status {status}, and `X-Correlation-Id` returns the same identifier.')
    page.json(failed)

    page.text('### 2. The log', 'All lines with this correlation id:')
    lines = log_of(bank, 'walk-first')
    expect('log lines of the failed command', len(lines), 1)
    page.json(lines[0])
    page.text('The payload is not in it, and neither are account numbers or the amount.')

    page.text('### 3. The audit trail and the books', 'The transfer was rolled back. The refusal has an audit record of its own, written in '
              'a new transaction:')
    page.json(json.loads(bank.sql(AUDIT.format('walk-first'))))
    expect('journals of the failed command', bank.number("select count(*) from journal where correlation_id = 'walk-first'"), 0)
    expect('balance after the failure', balance(teller), before)
    page.text(f'No journal carries the identifier, and the balance of the debited account is still {before}. The key was not used up:')
    status, stored = teller.authorised('GET', f'/api/v1/requests/{KEY}')
    expect('looking up the key', (status, stored['error']['symbol']), (404, 'NOT_FOUND'))
    page.block(f'GET /api/v1/requests/{KEY}\n\n{status} {stored["error"]["symbol"]}')

    page.text('### 4. The metrics', 'What an alert or a dashboard sees:')
    page.block(samples(bank, 'nexus_command_outcomes_total'))

    page.text('### 5. The same request again', 'The client repeats the request with the same key. It is a new request, so it has a '
              'correlation id of its own.')
    page.block(request('walk-second'))
    status, posted = send(teller, 'walk-second')
    expect('the second answer', (status, posted['status'], posted['replayed']), (200, 'POSTED', False))
    page.json(posted)
    journal = json.loads(bank.sql("select json_build_object('reference', reference, 'txn_code', txn_code, 'maker', maker, 'request_key', "
                                  "request_key, 'correlation_id', correlation_id) from journal where correlation_id = 'walk-second'"))
    expect('reference of the journal', journal['reference'], posted['reference'])
    page.text('Now a journal exists. It and its audit record name the second request:')
    page.json(journal)
    page.json(json.loads(bank.sql(AUDIT.format('walk-second'))))

    page.text('### 6. And once more', 'A third request with this key posts nothing. It gets the stored result with `replayed` set. Its audit '
              'record keeps the identifier of the request that asked:')
    status, replayed = send(teller, 'walk-third')
    expect('the third answer', (status, replayed['reference'], replayed['replayed']), (200, posted['reference'], True))
    page.json(json.loads(bank.sql(AUDIT.format('walk-third'))))
    expect('journals of the key', bank.number(f"select count(*) from journal where request_key = '{KEY}'"), 1)
    page.block(samples(bank, 'nexus_command_(outcomes|replays)_total'))


def without_database(bank, page):
    teller = Client(bank, 'TELLER01')
    teller.get('/api/v1/system/business-day')
    page.text('### 7. The database is away', 'After `docker compose stop database` the process still lives, so nobody has to restart it, but '
              'it is not ready:')
    bank.compose('stop', 'database')
    answers = {}
    for path in ('/actuator/health/liveness', '/actuator/health/readiness'):
        status, body = bank.management(path)
        answers[path] = status
        page.block(f'GET {path}\n\n{status} {json.dumps(json.loads(body))}')
    expect('health without a database', list(answers.values()), [200, 503])
    status, refused = send(teller, 'walk-no-database')
    expect('the answer without a database', (status, refused['error']['symbol']), (500, 'INTERNAL_ERROR'))
    page.text('A command is answered after a few seconds. Nothing was posted, and the same key may be used again:')
    page.json(refused['error'])
    lines = log_of(bank, 'walk-no-database')
    own = [line for line in lines if line['log']['logger'].startswith('io.nexus400.')]
    page.text('It cannot be audited, because the audit trail is in the same database. The log is the only trace. The connection pool '
              f'wrote {len(lines) - len(own)} lines about connections that were closed, and the engine these:')
    page.block('\n'.join(f"{line['log']['level']:<5} {line['log']['logger'].rsplit('.', 1)[-1]}: {line['message']}" for line in own))


def main():
    page = Page()
    with Sandbox('walk') as bank:
        info = Client(bank, 'TELLER01').get('/api/v1/system/info')
        expect('commit of the server', info['build']['commit'], bank.commit)
        page.text(f"Recorded on {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC from commit `{bank.commit[:12]}` in reference mode: "
                  f"{info['database']['product']} {info['database']['version']}, server and database in containers on one machine.")
        walk(bank, page)
        without_database(bank, page)
    section = '\n'.join(page.lines).rstrip()
    if '--print' in sys.argv:
        print(section)
        return
    head, rest = PAGE.read_text().split(BEGIN)
    PAGE.write_text(f'{head}{BEGIN}\n\n{section}\n\n{END}{rest.split(END)[1]}')
    print(f'Written to {PAGE.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
