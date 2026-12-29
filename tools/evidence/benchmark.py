#!/usr/bin/env python3
"""Measures internal transfers over HTTP at several numbers of clients. README.md explains the method and its limits."""
import argparse
import math
import random
import time
import uuid
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from types import SimpleNamespace

from evidence import Evidence, hardware
from sandbox import Client, Sandbox

FUNDS = '003410000001'
ACCOUNTS = 200
LEVELS = ((1, 'spread'), (4, 'spread'), (8, 'spread'), (16, 'spread'), (16, 'one debited account'))
SETTINGS = ('synchronous_commit', 'fsync', 'shared_buffers', 'max_connections')


def transfer(client, source, target, amount):
    return client.command('transfer-internal', {'fromAccountNo': source, 'toAccountNo': target, 'amount': str(amount)}, str(uuid.uuid4()))


def client_process(port, token, accounts, workload, seconds):
    """One client that sends its next transfer as soon as it has the answer to the last one."""
    client, choice = Client(SimpleNamespace(port=port), 'TELLER01', steady=True), random.Random()
    client.token = token
    client.get('/api/v1/system/business-day')
    durations, refused, processor = [], Counter(), time.process_time()
    end = time.monotonic() + seconds
    while (started := time.monotonic()) < end:
        source, target = choice.sample(accounts, 2)
        if workload != 'spread':
            source, target = accounts[0], choice.choice(accounts[1:])
        answer = transfer(client, source, target, choice.randint(1, 100))
        if answer['status'] == 'POSTED':
            durations.append((time.monotonic() - started) * 1000)
        else:
            refused[answer['error']['symbol']] += 1
    return durations, refused, time.process_time() - processor


def processor_times():
    """Busy and total time of all processors since the start of the machine, in clock ticks."""
    user, nice, system, idle, waiting, *others = map(int, Path('/proc/stat').read_text().splitlines()[0].split()[1:9])
    busy = user + nice + system + sum(others)
    return busy, busy + idle + waiting


def busy_share(before, after):
    return round((after[0] - before[0]) / max(1, after[1] - before[1]), 3)


def percentile(ordered, share):
    """Nearest rank: the smallest measured value that at least this share of all values does not exceed."""
    return round(ordered[math.ceil(share * len(ordered)) - 1], 1)


def measure(bank, token, accounts, clients, workload, seconds):
    before = processor_times()
    with ProcessPoolExecutor(clients) as pool:
        parts = [part.result() for part in
                 [pool.submit(client_process, bank.port, token, accounts, workload, seconds) for _ in range(clients)]]
    durations = sorted(duration for part, _, _ in parts for duration in part)
    refused = sum((part for _, part, _ in parts), Counter())
    return {'clients': clients, 'accounts': workload, 'seconds': seconds, 'posted': len(durations), 'notPosted': dict(refused),
            'postedPerSecond': round(len(durations) / seconds, 1),
            'milliseconds': {'p50': percentile(durations, .50), 'p95': percentile(durations, .95), 'p99': percentile(durations, .99),
                             'max': round(durations[-1], 1)},
            'processorsBusy': busy_share(before, processor_times()),
            'processorsBusyWithTheClients': round(sum(part for _, _, part in parts) / seconds / hardware()['processors'], 3)}


def funded_accounts(bank):
    """New accounts of one customer, so that clients seldom meet at the same balance. The first one gets more money."""
    service, teller = Client(bank, 'CSR01', steady=True), Client(bank, 'TELLER01', steady=True)
    accounts = []
    for number in range(ACCOUNTS):
        opened = service.command('account-open', {'cifNo': '0010000001', 'productCode': 'SAV-REG', 'branch': '001', 'currency': 'IDR'})
        accounts.append(opened['result']['accountNo'])
        funded = transfer(teller, FUNDS, accounts[-1], 40_000_000 if number == 0 else 1_000_000)
        if funded['status'] != 'POSTED':
            raise RuntimeError(funded)
    return accounts, teller.token


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('--warm-up', type=int, default=30, help='seconds with 8 clients that are not counted')
    options.add_argument('--seconds', type=int, default=20, help='seconds of every load level')
    options.add_argument('--note', default='', help='what a reader has to know about this machine')
    options = options.parse_args()
    with Sandbox('benchmark') as bank:
        idle = processor_times()
        time.sleep(5)
        evidence = Evidence('benchmark-transfers', bank)
        evidence.observed = {'note': options.note, 'processorsBusyBeforeTheRun': busy_share(idle, processor_times()),
                             'fundedAccounts': ACCOUNTS, 'warmUpSeconds': options.warm_up,
                             'databaseSettings': {name: bank.sql(f'show {name}') for name in SETTINGS}}
        accounts, token = funded_accounts(bank)
        journals = bank.number('select count(*) from journal')
        warm_up = measure(bank, token, accounts, 8, 'spread', options.warm_up)
        levels = []
        for clients, workload in LEVELS:
            levels.append(measure(bank, token, accounts, clients, workload, options.seconds))
            print(levels[-1], flush=True)
        evidence.observed['levels'] = levels
        evidence.check('transfers that were not posted', 0, sum(sum(level['notPosted'].values()) for level in [warm_up, *levels]))
        evidence.check('journals of the run', warm_up['posted'] + sum(level['posted'] for level in levels),
                       bank.number('select count(*) from journal') - journals)
        operator = Client(bank, 'OPER01')
        evidence.check_books(operator, 'after the run')
        evidence.save(operator)


if __name__ == '__main__':
    main()
