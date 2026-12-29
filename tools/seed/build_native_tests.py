#!/usr/bin/env python3
"""Writes native/ibmi/tests/scenario/nxfixt.sql from the scenarios and expected documents of contracts/fixtures.

Usage: python3 tools/seed/build_native_tests.py [--check]

  --check  write nothing, fail when the file is out of date

An expected document becomes facts: a kind, an item and a value as text. Module NXTFACT reads the same facts from the
database after a scenario, so one comparison covers every part of the document. Amounts are written as VARCHAR(decimal)
of Db2 for i returns them, without a zero before the decimal point.
"""
import collections
import json
import pathlib
import re
import sys
import textwrap

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURES = ROOT / 'contracts' / 'fixtures'
TARGET = ROOT / 'native' / 'ibmi' / 'tests' / 'scenario' / 'nxfixt.sql'
WIDTH = 100
ROWS_PER_INSERT = 200
FACT_LENGTH = 1500


def amount(text):
    return re.sub(r'^(-?)0\.', r'\1.', text)


def literal(value):
    if value is None:
        return ['null']
    if isinstance(value, int):
        return [str(value)]
    if not value.isascii():
        # JSON writes every other character in ASCII, and the database reads it back.
        document = json.dumps({'text': value}, separators=(',', ':'))
        return ['json_value(', *quoted(document), f", 'lax $.text' returning varchar({FACT_LENGTH}) ccsid 1208)"]
    return quoted(value)


def quoted(value):
    text = value.replace("'", "''")
    size = WIDTH - 20
    pieces = []
    while len(text) > size:
        # A doubled apostrophe must stay in one piece.
        cut = size - 1 if (len(text[:size]) - len(text[:size].rstrip("'"))) % 2 else size
        pieces.append(text[:cut])
        text = text[cut:]
    pieces.append(text)
    return [f"{'concat ' if i else ''}'{p}'" for i, p in enumerate(pieces)]


def row(values):
    """One row of a VALUES clause, broken before column WIDTH."""
    lines = ['  (']
    for n, value in enumerate(values):
        for i, piece in enumerate(literal(value)):
            text = piece if i or not n else f', {piece}'
            if len(lines[-1]) + len(text) + 3 > WIDTH:
                lines.append('    ')
            lines[-1] += text
    return '\n'.join(line.rstrip() for line in lines) + ')'


def insert(table, columns, rows):
    out = []
    for start in range(0, len(rows), ROWS_PER_INSERT):
        body = ',\n'.join(row(r) for r in rows[start:start + ROWS_PER_INSERT])
        names = textwrap.fill(', '.join(columns), WIDTH, initial_indent='  ', subsequent_indent='  ')
        out.append(f'insert into {table} (\n{names}\n) values\n{body};\n')
    return out


def step_facts(step):
    if 'counts' in step:
        return [('STEP', f"{step['id']} {outcome}", str(n)) for outcome, n in step['counts'].items()]
    outcome = step['status']
    if step['replayed']:
        outcome += ':replayed'
    elif step['error']:
        outcome += f":{step['error']}"
    journal = f" {step['journal']}" if step['journal'] else ''
    out = [('STEP', step['id'], outcome + journal), ('DATES', step['id'], f"{step['businessDate']} {step['auditDate']}")]
    if step['field']:
        out.append(('FIELD', step['id'], step['field']))
    if step['result']:
        out.append(('RESULT', step['id'], ' '.join(step['result'])))
    return out


def journal_fact(journal):
    head = f"{journal['txnCode']} {journal['businessDate']} {journal['originBranch']}"
    if journal['reversalOf']:
        head += f" reverses {journal['reversalOf']}"
    lines = [
        '/'.join((x['branch'], x['gl'], x['accountNo'] or '-', x['currency'], x['drCr'], amount(x['amount'])))
        for x in journal['lines']
    ]
    return ' '.join([head, *lines])


def facts(expected):
    out = [fact for step in expected['steps'] for fact in step_facts(step)]
    out += [('JOURNAL', j['label'], journal_fact(j)) for j in expected['journals']]
    out += [('NARRATIVE', j['label'], j['narrative']) for j in expected['journals'] if j['narrative']]
    for a in expected['accounts']:
        value = (
            f"{a['currency']} {a['status']} {a['restriction']} {amount(a['ledger'])} {amount(a['available'])} "
            f"{amount(a['accruedInterest'])} {amount(a['accruedPosted'])}"
        )
        out.append(('ACCOUNT', a['accountNo'], value))
    out += [('GL', key, amount(value)) for key, value in expected['gl'].items()]
    for t in expected['termDeposits']:
        terms = f"{amount(t['principal'])} {amount(t['rate'])} {t['startDate']} {t['maturityDate']}"
        out.append(('DEPOSIT', t['accountNo'], f"{t['status']} {terms} {t['instruction']}"))
    for loan in expected['loans']:
        parts = [':'.join(amount(x) for x in i.split(':')) for i in loan['instalments']]
        out.append(('LOAN', loan['accountNo'], ' '.join([loan['status'], amount(loan['payment']), *parts])))
    for number, run in enumerate(expected['batches'], 1):
        head = f"{run['kind']} {run['businessDate']} {run['status']} {run['attempts']}"
        out.append(('BATCH', str(number), ' '.join([head, *run['steps']])))
    for name, items in expected['openItems'].items():
        for item, n in collections.Counter(items).items():
            out.append(('OPEN', f'{name} {item}', str(n)))
    day = expected['day']
    out.append(('DAY', 'day', f"{day['businessDate']} {day['state']}"))
    return out


def build():
    scenarios, steps, expectations = [], [], []
    for path in sorted((FIXTURES / 'scenarios').glob('SC-*.json')):
        scenario = json.loads(path.read_text(encoding='utf-8'))
        expected = json.loads((FIXTURES / 'expected' / path.name).read_text(encoding='utf-8'))
        name = scenario['id'][:6]
        overrides = scenario.get('seedOverrides', {})
        if set(overrides) - {'businessDate'}:
            raise SystemExit(f'{path.name}: NXRESET does not know every seed override in {sorted(overrides)}')
        scenarios.append((name, scenario['title'], overrides.get('businessDate')))
        for number, step in enumerate(scenario['steps'], 1):
            steps.append((
                name, number, step['id'], step['operation'], step['actor'], step['channel'], step['requestKey'],
                json.dumps(step['payload'], separators=(',', ':')), step.get('fault'), step.get('repeat', 1),
                'Y' if step.get('distinctKeys') else 'N',
            ))
        expectations += [(name, 'E', *fact) for fact in facts(expected)]
    if len({s[0] for s in scenarios}) != len(scenarios):
        raise SystemExit('Two scenarios have the same number')
    parts = [
        '-- Generated by tools/seed/build_native_tests.py from contracts/fixtures. Do not edit.\n',
        ''.join(f'delete from {t};\n' for t in ('TEST_REPORT', 'TEST_FACT', 'TEST_ANSWER', 'TEST_STEP', 'TEST_SCENARIO')),
        *insert('TEST_SCENARIO', ['scenario', 'title', 'business_date'], scenarios),
        *insert('TEST_STEP', [
            'scenario', 'step_no', 'step_id', 'operation', 'user_id', 'channel', 'request_key', 'payload', 'fault',
            'requests', 'distinct_keys',
        ], steps),
        *insert('TEST_FACT', ['scenario', 'side', 'kind', 'item', 'fact_value'], expectations),
    ]
    return '\n'.join(parts)


def main():
    text = build()
    if not text.isascii():
        raise SystemExit('The file must stay readable in every job CCSID')
    if sys.argv[1:] == ['--check']:
        if not TARGET.exists() or TARGET.read_text(encoding='utf-8') != text:
            raise SystemExit(f'{TARGET.relative_to(ROOT)} is out of date, run python3 tools/seed/build_native_tests.py')
        print(f'{TARGET.relative_to(ROOT)} matches the scenarios')
        return
    if sys.argv[1:]:
        raise SystemExit(__doc__)
    TARGET.write_text(text, encoding='utf-8')
    print(f'{TARGET.relative_to(ROOT)} written')


if __name__ == '__main__':
    main()
