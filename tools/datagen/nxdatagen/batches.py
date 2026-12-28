"""Start of day, end of day, end of month and end of year (SPEC sections 6 to 9)."""
from collections import defaultdict
from datetime import date
from itertools import groupby

from .bank import ACTIVE, CLOSED, CREDIT, DEBIT, DORMANT, HEAD_OFFICE, INACTIVE, NO_ACCOUNT, Defect
from .bankcalendar import plus_months
from .contract import LOAN, TERM_DEPOSIT
from .money import Annuity, money, penalty, posted, signed_money, simple_interest, six_places

BATCH = (HEAD_OFFICE, "BATCH", "BATCH", "", "")
OPERATOR = "OPER01"
START = {"SOD": 6 * 3600, "EOD": 22 * 3600, "EOM": 22 * 3600 + 1800, "EOY": 23 * 3600}
STEP_SECONDS = 20


class LoanBook:
    """A loan and where it stands in its plan. next is the position of the first instalment that is still scheduled."""

    __slots__ = ("loan", "account", "settlement", "start", "payment", "rows", "next", "history_paid", "due", "recognised", "paid",
                 "paid_off", "reserve", "help_on")

    def __init__(self, loan, payment, rows):
        self.loan, self.account, self.settlement = loan, loan.account.index, loan.settlement.index
        self.start, self.payment, self.rows = date.fromordinal(loan.start), payment, rows
        self.next = self.history_paid = 0
        self.due, self.recognised, self.paid = [], {}, {}
        self.paid_off, self.reserve, self.help_on = False, 0, None

    def due_date(self, position):
        return plus_months(self.start, position + 1)

    @property
    def scheduled_principal(self):
        return sum(principal for principal, _ in self.rows[self.next:])


class Batches:
    def __init__(self, bank, population):
        self.bank, self.population, self.contract, self.history = bank, population, bank.contract, population.history
        self.deposits, self.product = population.deposits, self.contract.product("LN-ANN")
        self.annuity = Annuity(self.product.rate)
        self.loans = [LoanBook(loan, *self.annuity.plan(loan.principal, loan.months)) for loan in population.loans]
        self.book = {book.account: book for book in self.loans}
        self.overdue = {}
        self.maturing, self.falling_due, self.watched = defaultdict(list), defaultdict(list), defaultdict(list)
        self.open_orders, self.open_suspense, self.tills = {}, {}, {}
        self.before_reconcile = None  # the take-over of the core seed, see play.py
        self.expiring = 0
        self._group_accounts()
        self._limits()

    def _group_accounts(self):
        """Accounts of one branch and product class lie together. A group is (first, end, branch, gl, product)."""
        bank, self.groups, position = self.bank, [], 0
        for _, members in groupby(range(len(bank.number)), key=lambda index: bank.number[index][:6]):
            end = position + sum(1 for _ in members)
            self.groups.append((position, end, bank.branch[position], bank.gl[position], self.contract.products[bank.product[position]]))
            position = end
        self.transactional = [group for group in self.groups if bank.kind[group[0]] not in (LOAN, TERM_DEPOSIT)]

    def _limits(self):
        row = next(row for row in self.contract.product_rows if row["code"] == "SAV-REG")
        self.inactive_after, self.dormant_after = row["inactiveAfterDays"], row["dormantAfterDays"]
        for first, end, *_ in self.transactional:
            for account in range(first, end):
                if self.bank.open[account]:
                    self.watch(account)

    # ---- agenda of the batches ----------------------------------------------------------------

    def watch(self, account):
        """Looks at the account again on the date it would become inactive or dormant if nothing happened."""
        status = self.bank.status[account]
        if status in (ACTIVE, INACTIVE):
            limit = self.inactive_after if status == ACTIVE else self.dormant_after
            self.watched[self.history.index_on_or_after(self.bank.last[account] + limit)].append(account)

    def expect_maturity(self, deposit):
        self.maturing[self.history.index_on_or_after(deposit.maturity)].append(deposit)

    def expect_instalment(self, book):
        if book.next < len(book.rows):
            self.falling_due[self.history.index_on_or_after(book.due_date(book.next).toordinal())].append(book)

    # ---- running a batch ----------------------------------------------------------------------

    def run(self, kind, steps):
        """steps are (name, function). A function returns the number of items; journals are counted here."""
        bank, output = self.bank, self.bank.output
        identifier, begin = bank.next_id("BR"), START[kind]
        rows, self.second = [], begin
        for position, (name, step) in enumerate(steps, 1):
            if name == "RECONCILE" and self.before_reconcile:
                self.before_reconcile()
                self.before_reconcile = None
            before = bank.journal_no
            items = step() if step else 0
            rows.append((identifier, position, name, "COMPLETED", items or 0, bank.journal_no - before, 1, bank.stamp(self.second),
                         bank.stamp(self.second + STEP_SECONDS - 1)))
            self.second += STEP_SECONDS
        output["batch_run"].row(identifier, kind, bank.day_text, "COMPLETED", OPERATOR, bank.stamp(begin), bank.stamp(self.second - 1), 1, None)
        for row in rows:
            output["batch_step"].row(*row)

    def start_of_day(self, index):
        self.index = index
        self.run("SOD", [("PRECHECK", None), ("ROLL_DATE", None), ("TD_MATURITY", self.mature_deposits), ("LOAN_DUE", self.recognise_instalments),
                         ("OPEN_DAY", None)])

    def end_of_day(self, index):
        self.index, self.following = index, self.history.next_after(index).toordinal()
        self.run("EOD", [("PRECHECK", self.require_closed_tills), ("EXPIRE_APPROVALS", self.expire_approvals), ("LOAN_AUTODEBIT", self.collect_instalments),
                         ("SAVINGS_ACCRUAL", self.accrue_savings), ("TD_ACCRUAL", self.accrue_deposits), ("DORMANCY", self.age_accounts),
                         ("RECONCILE", self.reconcile), ("GL_SNAPSHOT", lambda: self.snapshot("EOD")), ("AUDIT_SEAL", None), ("CLOSE_DAY", None)])
        if self.history.is_month_end(index):
            self.run("EOM", [("PRECHECK", None), ("INTEREST_CAPITALISATION", self.capitalise), ("MONTHLY_FEE", self.charge_fees),
                             ("RECONCILE", self.reconcile), ("GL_SNAPSHOT", lambda: self.snapshot("EOM"))])
        if self.history.is_year_end(index):
            self.run("EOY", [("PRECHECK", None), ("PL_CLOSE", self.close_year), ("RECONCILE", self.reconcile),
                             ("GL_SNAPSHOT", lambda: self.snapshot("EOY"))])

    def require_closed_tills(self):
        if self.tills:
            raise Defect("Tills are still open at the end of the day")

    def expire_approvals(self):
        """The rows were written with their expiry when the request was made, see services.py."""
        expired, self.expiring = self.expiring, 0
        return expired

    def _batch_post(self, code, lines, narrative):
        return self.bank.post(code, self.second, BATCH, lines, narrative)

    # ---- start of day -------------------------------------------------------------------------

    def mature_deposits(self):
        due = sorted((d for d in self.maturing.pop(self.index, ()) if d.status == "ACTIVE"), key=lambda deposit: deposit.account.index)
        for deposit in due:
            self._mature(deposit)
        return len(due)

    def _mature(self, deposit):
        bank, idr = self.bank, self.contract.idr
        account, linked = deposit.account.index, deposit.linked.index
        gross, branch = bank.posted[account], bank.branch[account]
        tax = bank.interest_tax(gross, idr, deposit.principal)
        target = account if deposit.instruction == "ROLLOVER_ALL" else linked
        lines = [(branch, "2100", NO_ACCOUNT, idr, DEBIT, gross), bank.account_line(CREDIT, target, gross)]
        if tax:
            lines += [bank.account_line(DEBIT, target, tax), (branch, "2200", NO_ACCOUNT, idr, CREDIT, tax)]
        if deposit.instruction == "PAYOUT":
            lines += [bank.account_line(DEBIT, account, deposit.principal), bank.account_line(CREDIT, linked, deposit.principal)]
        journal = self._batch_post("TDM", lines, "Term deposit maturity")
        bank.output["term_deposit_cycle"].row(bank.number[account], date.fromordinal(deposit.maturity), bank.day_text, deposit.instruction,
                                              money(gross), money(tax), journal)
        bank.accrued[account] = bank.posted[account] = 0
        if deposit.instruction == "PAYOUT":
            deposit.status = "MATURED"
            self.close_account(account)
            return
        if deposit.instruction == "ROLLOVER_ALL":
            deposit.principal += gross - tax
        deposit.start, deposit.rollovers = deposit.maturity, deposit.rollovers + 1
        deposit.maturity = plus_months(date.fromordinal(deposit.start), deposit.product.term).toordinal()
        self.expect_maturity(deposit)

    def close_account(self, account):
        self.bank.status[account], self.bank.closed[account] = CLOSED, self.bank.today

    def recognise_instalments(self):
        books = sorted(self.falling_due.pop(self.index, ()), key=lambda book: book.account)
        recognised = 0
        for book in books:
            if book.paid_off:
                continue
            position, book.next = book.next, book.next + 1
            book.due.append(position)
            book.recognised[position] = self.bank.today
            self.overdue[book.account] = book
            interest, branch, idr = book.rows[position][1], self.bank.branch[book.account], self.contract.idr
            self._batch_post("LNI", [(branch, "1210", NO_ACCOUNT, idr, DEBIT, interest), (branch, "4020", NO_ACCOUNT, idr, CREDIT, interest)],
                             f"Instalment {position + 1} due")
            self.expect_instalment(book)
            recognised += 1
        return recognised

    # ---- end of day ---------------------------------------------------------------------------

    def instalment_total(self, book, position):
        principal, interest = book.rows[position]
        late = penalty(principal + interest, self.product.penalty_rate, self.bank.today - book.recognised[position])
        return principal + interest + late, late

    def collect(self, book, source, context, second, narrative):
        """Pays the oldest due instalment in full. The caller has checked the money."""
        bank, idr, position = self.bank, self.contract.idr, book.due[0]
        principal, interest = book.rows[position]
        total, late = self.instalment_total(book, position)
        branch = bank.branch[book.account]
        lines = [bank.account_line(DEBIT, source, total), (branch, "1210", NO_ACCOUNT, idr, CREDIT, interest),
                 bank.account_line(CREDIT, book.account, principal)]
        if late:
            lines.append((branch, "4030", NO_ACCOUNT, idr, CREDIT, late))
        journal = bank.post("LNR", second, context, lines, narrative)
        del book.due[0]
        book.paid[position] = bank.today, journal, late
        if not book.due:
            del self.overdue[book.account]
            if book.next == len(book.rows):
                self.finish_loan(book)
        return journal

    def finish_loan(self, book):
        book.paid_off = True
        self.close_account(book.account)

    def collect_instalments(self):
        bank, collected = self.bank, 0
        for account in sorted(self.overdue):
            book = self.overdue[account]
            source = book.settlement
            while book.due and bank.status[source] == ACTIVE and bank.restriction[source] not in (1, 3):
                total, _ = self.instalment_total(book, book.due[0])
                if bank.ledger[source] - bank.held[source] < total:
                    break
                self.collect(book, source, BATCH, self.second, "Loan instalment collected")
                collected += 1
            bank.reserved[source] -= book.reserve
            book.reserve = 0
        return collected

    def accrue_savings(self):
        """Interest for the days to the next business date. The rows of the running month are kept, see columns.json."""
        bank, keep_rows = self.bank, self.index > self.last_month_end()
        days, currencies = self.following - bank.today, range(len(self.contract.currencies))
        items, pending = 0, []
        deltas = defaultdict(int)
        for first, end, branch, _, product in self.transactional:
            rows = [] if keep_rows else None
            changed, count = self._accrue_group(first, end, product.tiers, days, rows)
            items += count
            for currency, delta in changed.items():
                deltas[branch, currency] += delta
            if rows:
                pending.append((branch, rows))
        journals = self._post_accruals("ACS", "5010", deltas, "Savings interest")
        for branch, rows in pending:
            tails = [f"{journals.get((branch, currency), '')}\n" for currency in currencies]
            bank.output["interest_accrual"].lines([text + tails[currency] for text, currency in rows])
        return items

    def last_month_end(self):
        return max((i for i in range(len(self.history.days)) if self.history.is_month_end(i) and i < len(self.history.days) - 1), default=-1)

    def _accrue_group(self, first, end, tiers, days, rows):
        bank, changed, count = self.bank, defaultdict(int), 0
        ledger, accrued, posted_part, currencies = bank.ledger, bank.accrued, bank.posted, bank.currency
        units, number, day = self.contract.units, bank.number, bank.day_text
        for account in range(first, end):
            balance = ledger[account]
            if not balance:
                continue
            for minimum, rate in tiers:
                if balance >= minimum:
                    break
            count += 1
            currency, interest, delta = currencies[account], 0, 0
            if rate:
                interest = (2 * balance * rate * days + 3_650_000) // 7_300_000
                total = accrued[account] = accrued[account] + interest
                unit = units[currency]
                target = (2 * total + 10_000 * unit) // (20_000 * unit) * unit
                delta = target - posted_part[account]
                if delta:
                    posted_part[account] = target
                    changed[currency] += delta
            if rows is not None:
                rows.append((f"{number[account]},{day},{days},{balance // 100}.{balance % 100:02d},{six_places(rate)},"
                             f"{six_places(interest)},{money(delta)},", currency))
        return changed, count

    def _post_accruals(self, code, expense, deltas, narrative):
        journals, until = {}, date.fromordinal(self.following).isoformat()
        for (branch, currency), amount in sorted(deltas.items()):
            if amount:
                journals[branch, currency] = self._batch_post(code, [(branch, expense, NO_ACCOUNT, currency, DEBIT, amount),
                                                                     (branch, "2100", NO_ACCOUNT, currency, CREDIT, amount)],
                                                              f"{narrative} accrual to {until}")
        return journals

    def accrue_deposits(self):
        deltas, count = defaultdict(int), 0
        for deposit in self.deposits:
            if deposit.status == "ACTIVE" and self.bank.open[deposit.account.index]:
                deltas[deposit.account.branch, self.contract.idr] += self.accrue_deposit(deposit, self.following)
                count += 1
        self._post_accruals("ACT", "5020", deltas, "Term deposit interest")
        return count

    def accrue_deposit(self, deposit, until):
        """Computed from the start of the cycle. Returns the change of the posted figure."""
        bank, account = self.bank, deposit.account.index
        accrued = simple_interest(deposit.principal, deposit.product.rate, min(until, deposit.maturity) - deposit.start)
        target = posted(accrued, self.contract.units[self.contract.idr])
        delta = target - bank.posted[account]
        bank.accrued[account], bank.posted[account] = accrued, target
        return delta

    def age_accounts(self):
        """The last customer transaction date is day 1."""
        bank, moved = self.bank, 0
        for account in self.watched.pop(self.index, ()):
            if bank.status[account] in (ACTIVE, INACTIVE):
                age = bank.today - bank.last[account]
                status = DORMANT if age >= self.dormant_after else INACTIVE if age >= self.inactive_after else ACTIVE
                if status != bank.status[account] and status != ACTIVE:
                    bank.status[account] = status
                    moved += 1
                self.watch(account)
        return moved

    # ---- end of month and year ----------------------------------------------------------------

    def capitalise(self):
        bank, count, output = self.bank, 0, self.bank.output["interest_capitalisation"]
        for first, end, branch, *_ in self.transactional:
            for account in range(first, end):
                gross = bank.posted[account]
                if gross:
                    currency = bank.currency[account]
                    tax = bank.interest_tax(gross, currency, bank.ledger[account])
                    lines = [(branch, "2100", NO_ACCOUNT, currency, DEBIT, gross), bank.account_line(CREDIT, account, gross)]
                    if tax:
                        lines += [bank.account_line(DEBIT, account, tax), (branch, "2200", NO_ACCOUNT, currency, CREDIT, tax)]
                    journal = self._batch_post("INC", lines, "Interest capitalisation")
                    output.line(f"{bank.number[account]},{bank.day_text},{money(gross)},{money(tax)},{journal}\n")
                    count += 1
                bank.accrued[account] = bank.posted[account] = 0
        return count

    def charge_fees(self):
        bank, count, output = self.bank, 0, self.bank.output["monthly_fee"]
        for first, end, branch, _, product in self.transactional:
            if not product.fee:
                continue
            for account in range(first, end):
                if bank.status[account] == ACTIVE:
                    fee = min(product.fee, max(bank.ledger[account] - bank.held[account], 0))
                    if fee:
                        currency = bank.currency[account]
                        journal = self._batch_post("FEE", [bank.account_line(DEBIT, account, fee),
                                                           (branch, "4010", NO_ACCOUNT, currency, CREDIT, fee)], "Monthly account fee")
                        output.line(f"{bank.number[account]},{bank.day_text},{money(fee)},{journal}\n")
                        count += 1
        return count

    def close_year(self):
        bank, count = self.bank, 0
        for branch in range(len(self.contract.branches)):
            for currency in range(len(self.contract.currencies)):
                lines, net = [], 0
                for wanted in ("INCOME", "EXPENSE"):
                    for gl in sorted(self.contract.gl_class):
                        balance = bank.gl_balance(branch, gl, currency)
                        if self.contract.gl_class[gl] == wanted and balance:
                            lines.append((branch, gl, NO_ACCOUNT, currency, CREDIT if balance > 0 else DEBIT, abs(balance)))
                            net += balance
                if net:
                    lines.append((branch, "3020", NO_ACCOUNT, currency, DEBIT if net > 0 else CREDIT, abs(net)))
                if lines:
                    journal = self._batch_post("YEC", lines, "Year-end closing")
                    bank.output["year_end_close"].row(bank.day_text, self.contract.branch_codes[branch],
                                                      self.contract.currency_codes[currency], journal)
                    count += 1
        return count

    # ---- reconciliation and snapshot ----------------------------------------------------------

    def reconcile(self):
        """Computes the checks of SPEC section 9 from the state of the accounts, tills and open items, and stores the run."""
        bank, differences = self.bank, self.differences()
        failed = [name for name, value in differences if value]
        if failed:
            raise Defect(f"Reconciliation fails on {bank.day_text}: {', '.join(failed)}")
        identifier = bank.next_id("RC")
        bank.output["recon_run"].row(identifier, bank.day_text, bank.stamp(self.second), "BATCH", "PASS")
        for position, (name, value) in enumerate(differences, 1):
            bank.output["recon_check"].row(identifier, position, name, "PASS", money(value))
        return len(differences)

    def differences(self):
        bank, idr = self.bank, self.contract.idr
        trial, interbranch = defaultdict(int), defaultdict(int)
        for (branch, gl, currency), (debit, credit) in bank.cells.items():
            trial[branch, currency] += debit - credit
            if gl == "1900":
                interbranch[currency] += debit - credit
        subledger, payable = defaultdict(int), defaultdict(int)
        for first, end, branch, gl, product in self.groups:
            sign = 1 if product.kind == LOAN else -1
            if product.code == "SAV-FCY":
                for account in range(first, end):
                    subledger[branch, gl, bank.currency[account]] += sign * bank.ledger[account]
                    payable[branch, bank.currency[account]] -= bank.posted[account]
            else:
                subledger[branch, gl, idr] += sign * sum(bank.ledger[first:end])
                payable[branch, idr] -= sum(bank.posted[first:end])
        tills, interest = defaultdict(int), defaultdict(int)
        for till in self.tills.values():
            tills[till.branch, idr] += till.cash
        for book in self.overdue.values():
            interest[bank.branch[book.account], idr] += sum(book.rows[position][1] for position in book.due)
        clearing = {(HEAD_OFFICE, idr): -sum(order.amount for order in self.open_orders.values())}
        suspense = {(HEAD_OFFICE, idr): -sum(item.amount for item in self.open_suspense.values())}
        control = {product.gl for product in self.contract.products}
        by_gl = {key: debit - credit for key, (debit, credit) in bank.cells.items() if key[1] in control}

        def of(gl):
            return {(branch, currency): debit - credit for (branch, code, currency), (debit, credit) in bank.cells.items() if code == gl}

        return [("TRIAL_BALANCE", distance(trial, {})), ("INTERBRANCH", distance(interbranch, {})), ("SUBLEDGER", distance(subledger, by_gl)),
                ("TILL", distance(tills, of("1020"))), ("INTEREST_PAYABLE", distance(payable, of("2100"))),
                ("LOAN_INTEREST", distance(interest, of("1210"))), ("CLEARING", distance(clearing, of("2310"))),
                ("SUSPENSE", distance(suspense, of("2300")))]

    def snapshot(self, kind):
        bank, count, output = self.bank, 0, self.bank.output["gl_snapshot"]
        for branch, gl, currency in sorted(bank.cells):
            balance = bank.gl_balance(branch, gl, currency)
            if balance:
                output.row(bank.day_text, kind, self.contract.branch_codes[branch], gl, self.contract.currency_codes[currency],
                           signed_money(balance))
                count += 1
        return count


def distance(left, right):
    return sum(abs(left.get(key, 0) - right.get(key, 0)) for key in {*left, *right})
