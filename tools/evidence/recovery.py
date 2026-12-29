#!/usr/bin/env python3
"""Interrupts the bank from outside and compares the books: database stopped, server killed under load and inside batches."""
import subprocess
import threading
import time
from contextlib import contextmanager

import streams
from evidence import Evidence
from sandbox import Client, Lost, Sandbox, output

# Batch, business date, the step to interrupt and the account whose lock keeps the batch inside that step.
BATCHES = (('EOD', '2026-01-30', 'SAVINGS_ACCRUAL', '002400000001'),
           ('EOM', '2026-01-30', 'INTEREST_CAPITALISATION', '002400000001'),
           ('SOD', '2026-02-02', 'LOAN_DUE', '001700000001'),
           ('EOD', '2026-02-02', 'LOAN_AUTODEBIT', '001400000002'))


def books(state):
    """Everything of the bank itself: accounts, journals, loans, deposits, open items and the business day."""
    return {part: content for part, content in state.items() if part != 'batches'}


def attempts(state):
    return [run['attempts'] for run in state['batches']]


def steps(state):
    """Every step with its counts. An interruption adds audit records, so the seal of the audit log counts more of them."""
    return [[':'.join(step.split(':')[:2]) if step.startswith('AUDIT_SEAL:') else step for step in run['steps']]
            for run in state['batches']]


class Recovery:

    def __init__(self, bank, evidence):
        self.bank = bank
        self.evidence = evidence
        self.operator = Client(bank, 'OPER01')
        self.admin = Client(bank, 'ADMIN01')

    def reset(self):
        status, position = self.admin.authorised('POST', '/api/v1/sandbox/reset', {'seed': 'core'})
        return status, position.get('lastReference')

    def state(self):
        return self.admin.get('/api/v1/sandbox/state')

    # Streams of commands

    def stop_database(self):
        started = self.server_start()
        self.bank.compose('stop', 'database')
        time.sleep(3)
        down = self.bank.management('/actuator/health/readiness')[0]
        self.bank.start()
        self.evidence.check('readiness while the database is away', 503, down)
        self.evidence.check('readiness after its return', 200, self.bank.management('/actuator/health/readiness')[0])
        self.evidence.check('the server went on without a restart', started, self.server_start())

    def server_start(self):
        return output('docker', 'inspect', '--format', '{{.State.StartedAt}}', self.bank.compose('ps', '--all', '--quiet', 'server'))

    def kill_server(self):
        self.bank.kill_server()
        self.bank.start()

    def stream(self, name, interruption):
        before = streams.balances(self.bank)
        transfers = streams.run_through(self.bank, name, interruption)
        streams.verify(self.evidence, self.bank, name, before, transfers)
        self.evidence.check_books(self.operator, f'after {name}')

    # Batches

    def batches(self, run):
        """The state after four batches on fresh data. They are month end, so interest, fees, maturity and an instalment are due."""
        self.reset()
        Client(self.bank, 'TELLER01').command('till-close', {'countedAmount': '100000000'})
        for batch in BATCHES:
            result = run(*batch)
            if result['status'] != 'COMPLETED':
                raise RuntimeError(f'{batch}: {result}')
        return self.state()

    def undisturbed(self, kind, date, _step, _account):
        return self.operator.command('batch-run', {'kind': kind, 'businessDate': date})

    def stopped(self, kind, date, step, _account):
        key = f'stopped-{kind}-{date}'
        refused = self.operator.command('batch-run', {'kind': kind, 'businessDate': date, 'failAtStep': step})
        self.evidence.check(f'{kind} {date} stops at {step}', 'BATCH_STEP_FAILED', refused['error']['symbol'])
        self.operator.command('batch-run', {'kind': kind, 'businessDate': date}, key)
        return self.operator.command('batch-run', {'kind': kind, 'businessDate': date}, key)

    @contextmanager
    def lock_held(self, account, seconds):
        """A database session that keeps one account locked, so that whoever needs it stands still."""
        session = subprocess.Popen(self.bank.psql(f"""set application_name = 'obstacle'; begin;
                select 1 from account where account_no = '{account}' for update; select pg_sleep({seconds})"""),
                                   env=self.bank.environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            self.bank.wait_for("select count(*) from pg_stat_activity where application_name = 'obstacle' and wait_event = 'PgSleep'", '1')
            yield
        finally:
            self.bank.sql("select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'obstacle'")
            session.wait()

    def send_into_the_lock(self, client, path, request, key):
        """Returns the waiting client and a list for its answer, which stays empty when the connection breaks."""
        answers = []

        def send():
            try:
                answers.append(client.command(path, request, key))
            except Lost:
                pass

        thread = threading.Thread(target=send)
        thread.start()
        self.bank.wait_for("select count(*) from pg_stat_activity where wait_event_type = 'Lock'", '1')
        return thread, answers

    def planned_stop(self):
        """Longer than the 10 seconds after which Docker kills a container that has no other setting."""
        with self.lock_held('001400000002', 12):
            thread, answers = self.send_into_the_lock(
                Client(self.bank, 'TELLER01'), 'transfer-internal',
                {'fromAccountNo': '001400000001', 'toAccountNo': '001400000002', 'amount': '1000'}, 'planned-stop')
            self.bank.compose('stop', 'server')
            thread.join()
        self.bank.start()
        self.evidence.check('a command that runs while the server is told to stop', ['POSTED'], [answer['status'] for answer in answers])

    def killed(self, kind, date, step, account):
        key, request = f'killed-{kind}-{date}', {'kind': kind, 'businessDate': date}
        with self.lock_held(account, 120):
            thread, answers = self.send_into_the_lock(self.operator, 'batch-run', request, key)
            self.bank.kill_server()
            thread.join()
        left, items = self.bank.sql(f"""select r.status || ' at ' || s.step_name || ' ' || s.status, s.item_count
                from batch_run r join batch_step s using (run_id)
                where r.kind = '{kind}' and r.business_date = '{date}' and s.status <> 'COMPLETED' order by s.step_no limit 1""").split('|')
        self.evidence.check(f'{kind} {date} after the kill', f'RUNNING at {step} RUNNING', left)
        self.evidence.observed['itemsCommittedBeforeTheKill'] |= {f'{kind} {date} {step}': int(items)}
        self.evidence.check(f'{kind} {date}: answers the client got', 0, len(answers))
        self.bank.start()
        resumed = self.operator.command('batch-run', request, key)
        repeated = self.operator.command('batch-run', request, key)
        self.evidence.check(f'{kind} {date}: the repeated key returns the stored result', True,
                            repeated['replayed'] and repeated['result'] == resumed['result'])
        return resumed

    def run(self):
        first = self.state()
        self.stream('database-stop', self.stop_database)
        self.stream('server-kill', self.kill_server)
        self.planned_stop()
        undisturbed = self.batches(self.undisturbed)
        self.evidence.check_books(self.operator, 'after four batches')
        self.evidence.observed['batches'] = {
            'batches': [f'{kind} {date}' for kind, date, _, _ in BATCHES], 'journals': len(undisturbed['journals'])}
        self.evidence.check('attempts of the undisturbed batches', [1] * len(BATCHES), attempts(undisturbed))
        self.evidence.observed['itemsCommittedBeforeTheKill'] = {}
        for name, disturbance in (('stopped by a failing step and resumed', self.stopped),
                                  ('killed inside a step and resumed', self.killed)):
            interrupted = self.batches(disturbance)
            self.evidence.check(f'batches {name} leave the same journals, balances and loans as undisturbed ones', True,
                                books(interrupted) == books(undisturbed))
            self.evidence.check(f'batches {name} have the same steps with the same counts as undisturbed ones', True,
                                steps(interrupted) == steps(undisturbed))
            self.evidence.check(f'attempts of the batches {name}', [2] * len(BATCHES), attempts(interrupted))
            self.evidence.check_books(self.operator, f'after the batches {name}')
        self.evidence.check('a reset returns to the last seeded journal', (200, 'NX40018'), self.reset())
        self.evidence.check('and to the first state', True, self.state() == first)


def main():
    with Sandbox('recovery') as bank:
        evidence = Evidence('recovery', bank)
        recovery = Recovery(bank, evidence)
        recovery.run()
        evidence.save(recovery.admin)


if __name__ == '__main__':
    main()
