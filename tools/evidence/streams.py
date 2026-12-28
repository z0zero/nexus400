"""Clients that transfer money without a pause and repeat a request with its key until they know the result."""
import random
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

from sandbox import Client, Lost

ACCOUNTS = ('001400000001', '001400000002', '001400000003', '001410000001', '002400000001', '003400000001')
CLIENTS = 8
PATIENCE = 180


class Transfer:

    def __init__(self, key, source, target, amount):
        self.key = key
        self.source = source
        self.target = target
        self.amount = amount
        self.setbacks = []
        self.first = None

    def submit(self, client):
        return client.command('transfer-internal', {'fromAccountNo': self.source, 'toAccountNo': self.target,
                                                    'amount': str(self.amount)}, self.key)

    def submit_until_posted(self, client):
        deadline = time.monotonic() + PATIENCE
        while self.first is None:
            try:
                answer = self.submit(client)
                if answer['status'] == 'POSTED':
                    self.first = answer
                    return self
                self.setbacks.append(answer['error']['symbol'])
            except Lost as lost:
                self.setbacks.append(str(lost))
            if time.monotonic() > deadline:
                raise TimeoutError(f'{self.key} has no result: {Counter(self.setbacks)}')
            time.sleep(0.5)


def balances(bank):
    rows = bank.sql('select account_no, ledger_balance from account order by account_no').splitlines()
    return {number: Decimal(balance) for number, balance in (row.split('|') for row in rows)}


def run_through(bank, name, interruption):
    """Transfers for three seconds, lets the interruption happen under load and goes on for three seconds."""
    finished = threading.Event()

    def work(number):
        client, choice, done = Client(bank, 'TELLER01', steady=True), random.Random(number), []
        while not finished.is_set():
            source, target = choice.sample(ACCOUNTS, 2)
            transfer = Transfer(f'{name}-{number}-{len(done)}', source, target, choice.randint(1, 500))
            done.append(transfer.submit_until_posted(client))
        return done

    with ThreadPoolExecutor(CLIENTS) as pool:
        clients = [pool.submit(work, number) for number in range(CLIENTS)]
        try:
            time.sleep(3)
            interruption()
            time.sleep(3)
        finally:
            finished.set()
        return [transfer for client in clients for transfer in client.result()]


def verify(evidence, bank, name, before, transfers):
    """Every request took effect once, and whoever repeats a key gets the result that is stored."""
    expected = dict(before)
    for transfer in transfers:
        expected[transfer.source] -= transfer.amount
        expected[transfer.target] += transfer.amount
    with ThreadPoolExecutor(CLIENTS) as pool:
        repeated = list(pool.map(lambda part: [(transfer, transfer.submit(part[0])) for transfer in part[1]],
                                 [(Client(bank, 'TELLER01', steady=True), transfers[number::CLIENTS]) for number in range(CLIENTS)]))
    repeated = [pair for part in repeated for pair in part]
    count = len(transfers)
    evidence.check(f'{name}: journals of the requests', count,
                   bank.number(f"select count(*) from journal where request_key like '{name}-%'"))
    evidence.check(f'{name}: distinct request keys of these journals', count,
                   bank.number(f"select count(distinct request_key) from journal where request_key like '{name}-%'"))
    evidence.check(f'{name}: repeated keys that returned the stored result with the same reference', count,
                   sum(answer['replayed'] and answer['reference'] == transfer.first['reference'] for transfer, answer in repeated))
    evidence.check(f'{name}: accounts with another balance than the transfers give', 0,
                   sum(expected[number] != balance for number, balance in balances(bank).items()))
    interrupted = [transfer for transfer in transfers if transfer.setbacks]
    evidence.observed[name] = {
        'clients': CLIENTS, 'transfers': count, 'answeredAtTheFirstAttempt': count - len(interrupted),
        'repeatedByTheClient': len(interrupted),
        'ofThesePostedBeforeTheRepetition': sum(transfer.first['replayed'] for transfer in interrupted),
        'whatTheClientsSaw': dict(Counter(setback for transfer in transfers for setback in transfer.setbacks))}
