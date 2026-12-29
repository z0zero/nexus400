"""Recomputes every batch from the replayed state and compares it with the journals and files (SPEC sections 6 to 9)."""
from datetime import date, timedelta

from .files import Cursor
from .rules import HEAD_OFFICE, IDR, add_months, money, show, six
from .state import ACTIVE, CLOSED, DORMANT, INACTIVE, NO_DEBIT

BATCH_HEADER = ("BATCH", "", "BATCH", HEAD_OFFICE, "", "", None)
STEPS = {"SOD": ("PRECHECK", "ROLL_DATE", "TD_MATURITY", "LOAN_DUE", "OPEN_DAY"),
         "EOD": ("PRECHECK", "EXPIRE_APPROVALS", "LOAN_AUTODEBIT", "SAVINGS_ACCRUAL", "TD_ACCRUAL", "DORMANCY", "RECONCILE", "GL_SNAPSHOT",
                 "AUDIT_SEAL", "CLOSE_DAY"),
         "EOM": ("PRECHECK", "INTEREST_CAPITALISATION", "MONTHLY_FEE", "RECONCILE", "GL_SNAPSHOT"),
         "EOY": ("PRECHECK", "PL_CLOSE", "RECONCILE", "GL_SNAPSHOT")}
# Steps that handle the business day alone. No order still waits for its answer when a batch starts.
DAY_STEPS = ("PRECHECK", "ROLL_DATE", "OPEN_DAY", "CLOSE_DAY")
CHECKS = ("TRIAL_BALANCE", "INTERBRANCH", "SUBLEDGER", "TILL", "INTEREST_PAYABLE", "LOAN_INTEREST", "CLEARING", "SUSPENSE")


class Cycle:
    """post(code, lines) takes the next journal, compares it and returns its number, or None when it is missing."""

    def __init__(self, state, rules, findings, data, business, people, post):
        self.state, self.rules, self.findings, self.business, self.people, self.post = state, rules, findings, business, people, post
        self.files = {name: Cursor(data.rows(name)) for name in
                      ("interest_accrual", "interest_capitalisation", "monthly_fee", "term_deposit_cycle", "gl_snapshot", "year_end_close",
                       "batch_run", "batch_step", "recon_run", "recon_check")}
        self.accrual_rows_from = data.manifest["business"]["accrualRowsFrom"]
        self.transactional = [account for account in state.ordered if account.is_transactional]
        self.deposits, self.loans = list(state.deposits.values()), list(state.loans.values())
        self.counts, self.take_over = {}, None

    def expect_row(self, check, table, wanted):
        row = self.files[table].peek()
        if row != wanted:
            self.findings.add(check, f"{table}.csv: next row {row}, expected {wanted}")
        else:
            self.files[table].take()

    # ---- frame --------------------------------------------------------------------------------

    def run(self, kind, day):
        """Plays the steps, then compares batch_run, batch_step and the reconciliation. The work of a step returns what it handled."""
        self.day, self.text = day, day.isoformat()
        self.counts = {}
        work = {"EXPIRE_APPROVALS": lambda: self.people.expired.get(self.text, 0), "TD_MATURITY": self.mature, "LOAN_DUE": self.recognise, "LOAN_AUTODEBIT": self.collect, "SAVINGS_ACCRUAL": self.accrue_savings,
                "TD_ACCRUAL": self.accrue_deposits, "DORMANCY": self.age, "RECONCILE": self.reconcile, "INTEREST_CAPITALISATION": self.capitalise,
                "MONTHLY_FEE": self.charge, "PL_CLOSE": self.close_year, "GL_SNAPSHOT": lambda: self.snapshot(kind)}
        for step in STEPS[kind]:
            if step == "RECONCILE" and self.take_over:
                self.take_over()
                self.take_over = None
            before = self.state.last_journal
            handled = work[step]() if step in work else int(step in DAY_STEPS)
            self.counts[step] = handled, self.state.last_journal - before
        self._check_run(kind)

    def _check_run(self, kind):
        run = self.files["batch_run"].take()
        if run is None or run[1:5] != [kind, self.text, "COMPLETED", "OPER01"] or not self.text <= run[5] <= run[6] <= f"{self.text} 24":
            self.findings.add("BATCHES", f"{kind} of {self.text}: batch_run.csv holds {run}")
            return
        finished = run[5]
        for position, name in enumerate(STEPS[kind], 1):
            row, (handled, journals) = self.files["batch_step"].take(), self.counts[name]
            if row is None or row[:6] != [run[0], str(position), name, "COMPLETED", str(handled), str(journals)] or \
                    not finished <= row[7] <= row[8] <= run[6]:
                self.findings.add("BATCHES", f"{kind} of {self.text}: step {name} with {handled} records and {journals} journals, found {row}")
                return
            finished = row[8]

    # ---- opening position ---------------------------------------------------------------------

    def open_books(self, opening, first):
        """State after the end of month of the opening date: loans with their paid instalments and deposits with their accrual."""
        self.day, self.following, self.text = opening, first, opening.isoformat()
        for loan in self.loans:
            if loan.start <= opening and loan.account.joined:
                loan.started = True
                while loan.next < loan.months and add_months(loan.start, loan.next + 1) <= opening:
                    due = add_months(loan.start, loan.next + 1)
                    paid = due + timedelta(days=7 - due.weekday()) if due.weekday() > 4 else due
                    loan.recognised[loan.next] = paid.toordinal()
                    loan.paid[loan.next] = paid.toordinal(), None, 0
                    loan.next += 1
                self.findings.compare("LOANS", f"Opening principal of {loan.account.number}", show(loan.account.ledger),
                                      show(loan.scheduled_principal))
        for deposit in self.deposits:
            account = deposit.account
            if account.joined and account.opened <= opening.toordinal():
                deposit.principal, deposit.start = account.ledger, date.fromordinal(account.opened)
                deposit.maturity = add_months(deposit.start, deposit.months)
                if deposit.maturity <= opening:
                    self.findings.add("TERM_DEPOSITS", f"{account.number} matured before the history")
        self.accrue_deposits()

    # ---- start of day -------------------------------------------------------------------------

    def mature(self):
        due = [deposit for deposit in self.deposits if deposit.start and deposit.status == "ACTIVE" and deposit.maturity <= self.day]
        for deposit in due:
            self._mature(deposit)
        return len(due)

    def _mature(self, deposit):
        account, linked, instruction = deposit.account, deposit.linked, deposit.instruction
        gross, branch = account.posted, account.branch
        contractual = self.rules.posted(self.rules.interest(deposit.principal, deposit.rate, (deposit.maturity - deposit.start).days), IDR)
        self.findings.compare("TERM_DEPOSITS", f"Interest of {account.number}", show(gross), show(contractual))
        tax = self.rules.tax(gross, IDR, deposit.principal)
        target = account if instruction == "ROLLOVER_ALL" else linked
        lines = [(branch, "2100", "", IDR, "D", gross), entry(target, "C", gross), entry(target, "D", tax), (branch, "2200", "", IDR, "C", tax)]
        if instruction == "PAYOUT":
            lines += [entry(account, "D", deposit.principal), entry(linked, "C", deposit.principal)]
        journal = self.post("TDM", lines)
        self.expect_row("TERM_DEPOSITS", "term_deposit_cycle", [account.number, deposit.maturity.isoformat(), self.text, instruction, show(gross),
                                                               show(tax), str(journal)])
        account.accrued = account.posted = 0
        if instruction == "PAYOUT":
            deposit.status, account.status, account.closed = "MATURED", CLOSED, self.day.toordinal()
            return
        if instruction == "ROLLOVER_ALL":
            deposit.principal += gross - tax
        deposit.start, deposit.rollovers = deposit.maturity, deposit.rollovers + 1
        deposit.maturity = add_months(deposit.start, deposit.months)

    def recognise(self):
        today, recognised = self.day.toordinal(), 0
        for loan in self.loans:
            while loan.started and not loan.is_paid_off and loan.next < loan.months and add_months(loan.start, loan.next + 1) <= self.day:
                interest, branch = loan.plan[loan.next][1], loan.account.branch
                loan.due.append(loan.next)
                loan.recognised[loan.next] = today
                loan.next += 1
                self.post("LNI", [(branch, "1210", "", IDR, "D", interest), (branch, "4020", "", IDR, "C", interest)])
                recognised += 1
        return recognised

    # ---- end of day ---------------------------------------------------------------------------

    def collect(self):
        if self.state.tills:
            self.findings.add("TILLS", f"{len(self.state.tills)} tills are open at the end of {self.text}")
        collected = 0
        for loan in self.loans:
            source = loan.settlement
            while loan.due and source.status == ACTIVE and source.restriction not in NO_DEBIT:
                total = sum(loan.plan[loan.due[0]]) + self.business.late_fee(loan, loan.due[0])
                if source.available < total:
                    break
                self.post("LNR", self.business.instalment_lines(loan, source, self.state.last_journal + 1))
                collected += 1
        return collected

    def accrue_savings(self):
        """round6(balance * rate * days / 36500) on every balance above zero."""
        days, deltas, journals, earning = (self.following - self.day).days, {}, {}, 0
        rows = self.files["interest_accrual"] if self.text >= self.accrual_rows_from else None
        interest_of, checked = self.rules.interest, rows is not None
        for account in self.transactional:
            balance = account.ledger
            if balance <= 0 or not account.joined or account.status == CLOSED:
                continue
            earning += 1
            rate = next(rate for minimum, rate in account.tiers if balance >= minimum)
            interest = delta = 0
            if rate:
                interest = interest_of(balance, rate, days)
                account.accrued += interest
                newly = (2 * account.accrued + 10_000 * account.unit) // (20_000 * account.unit) * account.unit
                delta = newly - account.posted
                account.posted = newly
                key = account.branch, account.currency
                deltas[key] = deltas.get(key, 0) + delta
            if checked:
                self._check_accrual(rows, account, days, balance, rate, interest, delta, journals)
        posted = self._post_accruals("ACS", "5010", deltas)
        for (branch, currency), numbers in journals.items():
            wanted = posted.get((branch, currency))
            if numbers != {"" if wanted is None else str(wanted)}:
                self.findings.add("ACCRUALS", f"{self.text} {branch} {currency}: rows name the journals {sorted(numbers)[:3]}, expected {wanted}")
        return earning

    def _check_accrual(self, rows, account, days, balance, rate, interest, delta, journals):
        row = rows.peek()
        if row is None or row[0] != account.number or row[1] != self.text or \
                (int(row[2]), money(row[3]), six(row[4]), six(row[5]), money(row[6])) != (days, balance, rate, interest, delta):
            self.findings.add("ACCRUALS", f"{account.number} on {self.text}: next row {row}, expected interest {interest} and delta {delta}")
            if row is None or row[0] != account.number:
                return
        journals.setdefault((account.branch, account.currency), set()).add(row[7])
        rows.take()

    def _post_accruals(self, code, expense, deltas):
        return {key: self.post(code, [(key[0], expense, "", key[1], "D", amount), (key[0], "2100", "", key[1], "C", amount)])
                for key, amount in sorted(deltas.items()) if amount}

    def accrue_deposits(self):
        deltas, active = {}, 0
        for deposit in self.deposits:
            account = deposit.account
            if not deposit.start or deposit.status != "ACTIVE" or not account.joined:
                continue
            active += 1
            elapsed = (min(self.following, deposit.maturity) - deposit.start).days
            account.accrued = self.rules.interest(deposit.principal, deposit.rate, elapsed)
            newly = self.rules.posted(account.accrued, IDR)
            deltas[account.branch, IDR] = deltas.get((account.branch, IDR), 0) + newly - account.posted
            account.posted = newly
        self._post_accruals("ACT", "5020", deltas)
        return active

    def age(self):
        """The last customer transaction date is day 1. An unknown date lies before the history on an account that was used since."""
        today, product = self.day.toordinal(), self.rules.products["SAV-REG"]
        inactive, dormant, changed = product["inactiveAfterDays"], product["dormantAfterDays"], 0
        for account in self.transactional:
            if account.last is not None and account.joined and account.status in (ACTIVE, INACTIVE):
                number, before = today - account.last + 1, account.status
                account.status = DORMANT if number > dormant else INACTIVE if number > inactive else before
                changed += account.status != before
        return changed

    # ---- end of month and year ----------------------------------------------------------------

    def capitalise(self):
        earning = 0
        for account in self.transactional:
            gross, branch, currency = account.posted, account.branch, account.currency
            earning += account.accrued > 0
            if gross:
                tax = self.rules.tax(gross, currency, account.ledger)
                journal = self.post("INC", [(branch, "2100", "", currency, "D", gross), entry(account, "C", gross), entry(account, "D", tax),
                                            (branch, "2200", "", currency, "C", tax)])
                self.expect_row("CAPITALISATION", "interest_capitalisation", [account.number, self.text, show(gross), show(tax), str(journal)])
            account.accrued = account.posted = 0
        return earning

    def charge(self):
        due = 0
        for account in self.transactional:
            if account.fee and account.status == ACTIVE and account.joined and account.opened <= self.state.today:
                due += 1
                fee = min(account.fee, max(account.available, 0))
                if fee:
                    journal = self.post("FEE", [entry(account, "D", fee), (account.branch, "4010", "", account.currency, "C", fee)])
                    self.expect_row("FEES", "monthly_fee", [account.number, self.text, show(fee), str(journal)])
        return due

    def close_year(self):
        closed = 0
        for branch, currency in sorted({(branch, currency) for branch, _, currency in self.state.cells}):
            lines, net = [], 0
            for wanted in ("INCOME", "EXPENSE"):
                for gl in sorted(code for code, row in self.rules.gl.items() if row["class"] == wanted):
                    if balance := self.state.balance(branch, gl, currency):
                        lines.append((branch, gl, "", currency, "C" if balance > 0 else "D", abs(balance)))
                        net += balance
            closed += len(lines)
            if lines:
                journal = self.post("YEC", [*lines, (branch, "3020", "", currency, "D" if net > 0 else "C", abs(net))])
                self.expect_row("YEAR_END", "year_end_close", [self.text, branch, currency, str(journal)])
        return closed

    # ---- reconciliation and snapshot ----------------------------------------------------------

    def reconcile(self):
        differences = self.differences()
        for name, difference in differences.items():
            if difference:
                self.findings.add("RECONCILIATION", f"{name} on {self.text} differs by {show(difference)}")
        run = self.files["recon_run"].take()
        if run is None or run[1] != self.text or run[3:] != ["BATCH", "PASS"]:
            self.findings.add("BATCHES", f"Reconciliation of {self.text}: recon_run.csv holds {run}")
        else:
            for position, name in enumerate(CHECKS, 1):
                self.expect_row("BATCHES", "recon_check", [run[0], str(position), name, "PASS", "0.00"])
        return len(CHECKS)

    def differences(self):
        """The checks of SPEC section 9 over accounts, tills and open items on one side and the journal lines on the other."""
        state, trial, interbranch, subledger, payable, interest = self.state, {}, {}, {}, {}, {}
        for (branch, gl, currency), (debits, credits) in state.cells.items():
            trial[branch, currency] = trial.get((branch, currency), 0) + debits - credits
            if gl == "1900":
                interbranch[currency] = interbranch.get(currency, 0) + debits - credits
        for account in state.ordered:
            if account.ledger:
                key = account.branch, account.gl, account.currency
                subledger[key] = subledger.get(key, 0) + (account.ledger if account.kind == "LOAN" else -account.ledger)
            if account.posted:
                key = account.branch, account.currency
                payable[key] = payable.get(key, 0) - account.posted
        for loan in self.loans:
            if loan.due:
                key = loan.account.branch, IDR
                interest[key] = interest.get(key, 0) + sum(loan.plan[position][1] for position in loan.due)
        tills = {}
        for till in state.tills.values():
            tills[till.branch, IDR] = tills.get((till.branch, IDR), 0) + till.cash
        control = {key: debits - credits for key, (debits, credits) in state.cells.items() if key[1] in self.rules.control}
        return {"TRIAL_BALANCE": distance(trial, {}), "INTERBRANCH": distance(interbranch, {}), "SUBLEDGER": distance(subledger, control),
                "TILL": distance(tills, self._gl("1020")), "INTEREST_PAYABLE": distance(payable, self._gl("2100")),
                "LOAN_INTEREST": distance(interest, self._gl("1210")),
                "CLEARING": distance({(HEAD_OFFICE, IDR): -sum(state.open_orders.values())}, self._gl("2310")),
                "SUSPENSE": distance({(HEAD_OFFICE, IDR): -sum(state.open_suspense.values())}, self._gl("2300"))}

    def _gl(self, code):
        return {(branch, currency): debits - credits for (branch, gl, currency), (debits, credits) in self.state.cells.items() if gl == code}

    def snapshot(self, kind):
        stored = 0
        for branch, gl, currency in sorted(self.state.cells):
            if balance := self.state.balance(branch, gl, currency):
                self.expect_row("SNAPSHOTS", "gl_snapshot", [self.text, kind, branch, gl, currency, show(balance)])
                stored += 1
        return stored

    def finish(self):
        names = {"interest_accrual": "ACCRUALS", "interest_capitalisation": "CAPITALISATION", "monthly_fee": "FEES",
                 "term_deposit_cycle": "TERM_DEPOSITS", "gl_snapshot": "SNAPSHOTS", "year_end_close": "YEAR_END"}
        for name, cursor in self.files.items():
            if cursor.peek():
                self.findings.add(names.get(name, "BATCHES"), f"{name}.csv has unexpected rows from {cursor.peek()} on")


def entry(account, side, amount):
    return account.branch, account.gl, account.number, account.currency, side, amount


def distance(left, right):
    return sum(abs(left.get(key, 0) - right.get(key, 0)) for key in {*left, *right})
