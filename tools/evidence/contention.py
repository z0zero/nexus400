#!/usr/bin/env python3
"""100 withdrawals that compete for one balance, and one request that arrives 50 times at the same moment."""
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

from evidence import Evidence
from sandbox import Client, Sandbox

CASHIERS = ('TELLER01', 'TELLER02', 'HEADTLR01', 'HEADTLR02')
SAVER = '001400000005'


def together(clients, request):
    """Sends all requests at once over open connections. Returns the answers and the most requests that were on their way together."""
    gate = threading.Barrier(len(clients))

    def send(client):
        client.get('/api/v1/system/business-day')
        gate.wait()
        started = time.monotonic()
        answer = request(client)
        return answer, started, time.monotonic()

    with ThreadPoolExecutor(len(clients)) as pool:
        sent = list(pool.map(send, clients))
    overlap = max(sum(started <= moment < ended for _, started, ended in sent) for _, moment, _ in sent)
    return [answer for answer, _, _ in sent], {'inFlightTogether': overlap,
                                               'seconds': round(max(e for *_, e in sent) - min(s for _, s, _ in sent), 3)}


def signed_in(bank, users, count):
    """Clients with a connection of their own that share the sessions of the users."""
    tokens = []
    for user in users:
        client = Client(bank, user)
        client.get('/api/v1/system/business-day')
        tokens.append((user, client.token))
    clients = [Client(bank, tokens[number % len(tokens)][0], steady=True) for number in range(count)]
    for number, client in enumerate(clients):
        client.token = tokens[number % len(tokens)][1]
    return clients


def outcomes(answers):
    return dict(sorted(Counter(answer['error']['symbol'] if answer['error'] else answer['status'] for answer in answers).items()))


def withdraw(bank, evidence):
    for cashier in CASHIERS[1:]:
        opened = Client(bank, cashier).command('till-open', {'amount': '10000000'})
        if opened['status'] != 'POSTED':
            raise RuntimeError(opened)
    evidence.check('balance before the withdrawals', '1000000.00', balance(bank, SAVER))
    answers, timing = together(signed_in(bank, CASHIERS, 100),
                               lambda client: client.command('cash-withdrawal', {'accountNo': SAVER, 'amount': '100000'}))
    evidence.check('100 withdrawals of 100000 from a balance of 1000000', {'INSUFFICIENT_FUNDS': 90, 'POSTED': 10}, outcomes(answers))
    evidence.check('balance after them', '0.00', balance(bank, SAVER))
    evidence.check('withdrawals in the journal', 10,
                   bank.number(f"""select count(*) from journal_line l join journal j using (journal_no)
                                   where l.account_no = '{SAVER}' and j.txn_code = 'WDL' and j.request_key is not null"""))
    evidence.observed['withdrawals'] = {'tills': len(CASHIERS)} | timing


def repeat(bank, evidence):
    key, request = 'fifty-times-the-same', {'fromAccountNo': '001400000001', 'toAccountNo': '001400000002', 'amount': '100000'}
    evidence.check('balance before the identical requests', '12500000.00', balance(bank, '001400000001'))
    clients = signed_in(bank, CASHIERS[:1], 50)
    answers, timing = together(clients, lambda client: client.command('transfer-internal', request, key))
    evidence.check('50 identical requests', {'POSTED': 50}, outcomes(answers))
    evidence.check('answers that say they repeat a stored result', 49, sum(answer['replayed'] for answer in answers))
    evidence.check('different references in the answers', 1, len({answer['reference'] for answer in answers}))
    evidence.check('journals with this key', 1, bank.number(f"select count(*) from journal where request_key = '{key}'"))
    evidence.check('balance after them', '12400000.00', balance(bank, '001400000001'))
    evidence.check('the lookup by key gives the same reference', answers[0]['reference'],
                   clients[0].get(f'/api/v1/requests/{key}')['reference'])
    evidence.check('the key with another amount', {'IDEMPOTENCY_KEY_REUSED': 1},
                   outcomes([clients[0].command('transfer-internal', request | {'amount': '100001'}, key)]))
    evidence.observed['identicalRequests'] = timing


def balance(bank, account):
    return bank.sql(f"select ledger_balance from account where account_no = '{account}'")


def main():
    with Sandbox('contention') as bank:
        evidence = Evidence('contention', bank)
        operator = Client(bank, 'OPER01')
        withdraw(bank, evidence)
        evidence.check_books(operator, 'after the withdrawals')
        repeat(bank, evidence)
        evidence.check_books(operator, 'after the identical requests')
        evidence.save(operator)


if __name__ == '__main__':
    main()
