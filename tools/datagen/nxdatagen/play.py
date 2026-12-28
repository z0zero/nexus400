"""Plays the history day by day: opening position, start of day, business, counters, end of day."""
import heapq
from datetime import date, timedelta

from .bank import CREDIT, DEBIT, HEAD_OFFICE, NO_ACCOUNT, Defect
from .contract import LOAN, TERM_DEPOSIT
from .money import HUNDREDTHS, cents, millionths
from .traffic import COUNTERS_CLOSE

HOUR = 3600
MILLION_RUPIAH = 1_000_000 * HUNDREDTHS
OPENING_CHUNK = 500
# The open business date stops here, before its end of day.
LAST_DAY_ENDS = 15 * HOUR
TILLS_CLOSE, LAST_TILLS_CLOSE = 16 * HOUR, 15 * HOUR + 1800
BACK_OFFICE, SECOND_BACK_OFFICE = "BACKOFC01", "BACKOFC02"
# Customer transactions of the planned events. All other events make none.
PLANNED = {"FIRST_DEPOSIT": 1, "PLACE_DEPOSIT": 1, "BREAK_DEPOSIT": 1, "DISBURSE": 1, "PAY_OFF": 1, "LARGE_DEBIT": 1, "CLOSE": 1,
           "FUND_PAYROLL": 1, "PAYROLL": 1, "LARGE_CASH": 1, "STRUCTURING": 3, "VELOCITY": 11, "HIGH_RISK": 1, "DOUBTFUL_PAYMENT": 1,
           "REFUSED_PAYMENT": 1, "SEED_TRANSFER": 1}


class History:
    def __init__(self, services, population, traffic, treasury, profile):
        self.services, self.population, self.traffic, self.treasury, self.profile = services, population, traffic, treasury, profile
        self.bank, self.batches, self.contract, self.days = services.bank, services.batches, services.contract, population.history
        self.idr, self.last = self.contract.idr, len(self.days.days) - 1
        self.agenda, self.stream = population.agenda, population.stream("events")
        self.differences = {}
        self.weights = self._day_weights()
        self.rates = self._rate_table()
        self._plan_seed_day()

    def play(self, report=lambda text: None):
        self.open_books()
        for index in range(self.last + 1):
            self.play_day(index)
            report(f"{self.days.days[index]}: {self.bank.transactions:,} transactions, {self.bank.journal_no:,} journals")
        missing = self.profile.transactions - self.bank.transactions
        if missing:
            raise Defect(f"The history holds {-missing} transactions too many" if missing < 0 else f"{missing} transactions are missing")

    # ---- plan ---------------------------------------------------------------------------------

    def _day_weights(self):
        """Paydays and the days after them, month ends, Mondays and December carry more business."""
        noise, paydays, weights = self.population.stream("day weights"), set(self.days.paydays()), []
        for index, day in enumerate(self.days.days):
            weight = 1000 + noise.between(-80, 80)
            for matches, percent in ((index in paydays, 165), (index - 1 in paydays, 140), (index - 2 in paydays, 120),
                                     (self.days.is_month_end(index), 135), (day.weekday() == 0, 110), (day.month == 12, 110)):
                if matches:
                    weight = weight * percent // 100
            weights.append(weight)
        weights[-1] = weights[-1] * 65 // 100  # ends in the afternoon
        return weights

    def _quota(self, index):
        """Random transactions of the day. What planned and collected transactions take away or leave is spread over the days left."""
        planned = [sum(PLANNED.get(event[2], 0) for event in self.agenda[day]) for day in range(index, self.last + 1)]
        remaining = self.profile.transactions - self.bank.transactions - sum(planned)
        if index < self.last:  # roughly one collected instalment per loan and month
            remaining -= (self.last - index) * len(self.batches.loans) // 21
        if remaining < 0:
            raise Defect("The scheduled business alone needs more transactions than the profile has. Use more transactions or fewer accounts.")
        return remaining * self.weights[index] // sum(self.weights[index:])

    def _rate_table(self):
        """Middle rates walk backwards from the first rate of the core seed. The last dates are the rates of the core seed."""
        stream, contract = self.population.stream("rates"), self.contract
        table = {(contract.currency_index[row["currency"]], date.fromisoformat(row["rateDate"])):
                 tuple(millionths(row[name]) for name in ("buy", "mid", "sell")) for row in contract.seed["fxRates"]}
        for currency in sorted({currency for currency, _ in table}):
            first = min(day for code, day in table if code == currency)
            buy, middle, sell = table[currency, first]
            low, high = middle - buy, sell - middle
            unit = 5_000_000
            for day in reversed([day for day in self.days.days if day < first]):
                steps = middle // 1300 // unit
                middle += stream.between(-steps, steps) * unit
                table[currency, day] = middle - low, middle, middle + high
        return table

    def _plan_seed_day(self):
        """The journals of the core seed on the open business date keep their times."""
        accounts = {account.number: account.index for account in self.population.accounts if account.seeded}
        self.seed_accounts = accounts
        for journal in self.contract.seed["journals"]:
            if journal["businessDate"] != self.contract.seed["businessDate"]:
                continue
            clock = journal["postedAt"][11:19].split(":")
            second = int(clock[0]) * HOUR + int(clock[1]) * 60 + int(clock[2])
            amount = cents(journal["lines"][0]["amount"])
            if journal["txnCode"] == "TIL":
                self.population.plan(self.last, second, "SEED_TILL", journal["maker"], amount)
            else:
                source, target = (accounts[line["accountNo"]] for line in journal["lines"])
                self.population.plan(self.last, second, "SEED_TRANSFER", source, target, amount, journal["maker"])

    def later(self, day, second, kind, *details):
        self.population.plan(min(day, self.last), second, kind, *details)

    # ---- opening position ---------------------------------------------------------------------

    def open_books(self):
        """The bank as it stood after the end of month of the date before the history. Equity balances the position."""
        bank, day = self.bank, self.days.opening
        bank.begin_day(day)
        self.services.now = 22 * HOUR
        for first, end, branch, gl, product in self.batches.groups:
            members = [account for account in range(first, end) if bank.open[account] and self._opening_balance(account)]
            for currency in range(len(self.contract.currencies)):
                chosen = [account for account in members if bank.currency[account] == currency]
                for start in range(0, len(chosen), OPENING_CHUNK):
                    self._open_accounts(chosen[start:start + OPENING_CHUNK], branch, currency, product)
        for branch in range(1, len(self.contract.branches)):
            self._opening([(branch, "1010", self.treasury.vault)], branch, self.idr, "vault cash")
        settlement = [(HEAD_OFFICE, "1030", self.treasury.atm_cash)] + [(HEAD_OFFICE, gl, amount)
                                                                        for gl, amount in self.treasury.settlement.items()]
        self._opening(settlement + [(HEAD_OFFICE, "1130", 50_000 * MILLION_RUPIAH)], HEAD_OFFICE, self.idr, "settlement accounts")
        self._open_products(day)

    def _opening_balance(self, account):
        planned = self.population.accounts[account]
        return self.batches.book[account].loan.principal if self.bank.kind[account] == LOAN else planned.opening

    def _open_accounts(self, accounts, branch, currency, product):
        bank, lines = self.bank, []
        for account in accounts:
            amount = self.population.accounts[account].opening
            if product.kind == LOAN:
                amount = self._opening_principal(self.batches.book[account])
            lines.append(bank.account_line(DEBIT if product.kind == LOAN else CREDIT, account, amount))
        total = sum(line[5] for line in lines)
        if product.kind == LOAN:
            lines.append((branch, "3010", NO_ACCOUNT, currency, CREDIT, total))
        else:
            cash = (HEAD_OFFICE, "1130") if currency == self.idr else (branch, "1010")
            lines.insert(0, (*cash, NO_ACCOUNT, currency, DEBIT, total))
        self._post_opening(lines, branch, f"{product.name} accounts")

    def _opening_principal(self, book):
        """Instalments due before the history were paid on their due date or on the next weekday."""
        opening = self.days.opening
        while book.next < len(book.rows) and book.due_date(book.next) <= opening:
            due = book.due_date(book.next)
            paid = due + timedelta(days=(7 - due.weekday()) % 7 if due.weekday() > 4 else 0)
            book.recognised[book.next], book.paid[book.next] = paid.toordinal(), (paid.toordinal(), None, 0)
            self.bank.last[book.account] = paid.toordinal()
            book.next += 1
        return book.scheduled_principal

    def _opening(self, positions, branch, currency, name):
        lines = [(place, gl, NO_ACCOUNT, currency, DEBIT, amount) for place, gl, amount in positions]
        lines.append((branch, "3010", NO_ACCOUNT, currency, CREDIT, sum(line[5] for line in lines)))
        self._post_opening(lines, branch, name)

    def _post_opening(self, lines, branch, name):
        self.bank.post("OPN", self.services.now, (branch, "BATCH", "SEED", "", ""), lines, f"Opening position {name}")
        self.services.now += 1

    def _open_products(self, day):
        """Deposits start with their accrual to the first business date, loans with their next instalment."""
        batches, first = self.batches, self.days.days[0].toordinal()
        deltas = {}
        for deposit in batches.deposits:
            if not deposit.in_history and deposit.account.opening:
                key = deposit.account.branch, self.idr
                deltas[key] = deltas.get(key, 0) + batches.accrue_deposit(deposit, first)
                batches.expect_maturity(deposit)
        batches.following, batches.second = first, self.services.now
        batches._post_accruals("ACT", "5020", deltas, "Term deposit interest")
        for book in batches.loans:
            if self.bank.open[book.account]:
                batches.expect_instalment(book)
                if book.loan.weak:
                    self._plan_help(book)

    def _plan_help(self, book):
        """Two of three late borrowers catch up some weeks after the first missed instalment, half of them at the counter."""
        first_missed = self.days.index_on_or_after(book.due_date(book.next).toordinal())
        if book.account % 3 or len(self.batches.loans) < 50:
            day = first_missed + self.stream.between(12, 28)
            if day < self.last - 1:
                self.later(day, self.stream.between(9 * HOUR, 14 * HOUR), "CATCH_UP", book)

    # ---- one business date --------------------------------------------------------------------

    def play_day(self, index):
        services, bank, is_last = self.services, self.bank, index == self.last
        bank.begin_day(self.days.days[index])
        self.index, self.differences = index, {}
        self.batches.start_of_day(index)
        services.now = 0
        self.traffic.begin_day({details[0].index for _, _, kind, details in self.agenda[index] if kind in ("CLOSE", "RESTRICT")})
        self._plan_office_day(index, is_last)
        ends = LAST_DAY_ENDS if is_last else 21 * HOUR
        quota, self.queue = self._quota(index), self.agenda[index]
        heapq.heapify(self.queue)
        for second in self.traffic.times(quota, ends):
            self._run_events(second)
            services.now = max(services.now, second)
            self.traffic.run_one()
            if self.traffic.reversals:
                self._plan_reversal()
        self._run_events(24 * HOUR)
        self.agenda[index] = []
        if is_last:
            self._fill_up()
        else:
            if index == self.last - 1:
                self.batches.before_reconcile = self.take_over_seed
            self.batches.end_of_day(index)
        self._write_risk_flags()

    def _run_events(self, until):
        while self.queue and self.queue[0][0] <= until:
            second, _, kind, details = heapq.heappop(self.queue)
            self.services.now = max(self.services.now, second)
            getattr(self, f"on_{kind.lower()}")(*details)

    def _fill_up(self):
        """Planned events of the last date may have needed fewer transactions than foreseen."""
        while self.bank.transactions < self.profile.transactions:
            self.services.receive(self.traffic.accounts.draw(self.stream), MILLION_RUPIAH)

    def _today(self, second, kind, *details):
        self.population.plan(self.index, second, kind, *details)

    def _plan_office_day(self, index, is_last):
        day = self.days.days[index]
        self._today(7 * HOUR + 1800, "set_rates")
        self._today(7 * HOUR + 2400, "treasury")
        self._today(8 * HOUR, "open_tills", is_last)
        if not is_last:
            self._today(8 * HOUR + 2700, "fund_instalments")
        if not (is_last and self.profile.open_tills):
            self._today(LAST_TILLS_CLOSE if is_last else TILLS_CLOSE, "close_tills")
        previous = self.days.days[index - 1] if index else self.days.opening
        for wanted, kind in ((10, "tax"), (20, "expenses")):
            if previous.replace(day=1) == day.replace(day=1) and previous.day < wanted <= day.day:
                self._today(14 * HOUR + 60 * wanted, kind)
        if previous.isocalendar()[:2] == day.isocalendar()[:2] and previous.weekday() < 2 <= day.weekday():
            self._today(14 * HOUR, "billers")
        if index % 6 == 3 or index == self.last:
            outcome = "PENDING" if is_last else "EXPIRED" if index % 4 == 1 else "REJECTED"
            self._today(14 * HOUR + 1800, "refused_request", outcome)

    def _plan_reversal(self):
        for details in self.traffic.reversals:
            second = self.services.now + self.stream.between(300, 2400)
            if second < (LAST_DAY_ENDS if self.index == self.last else COUNTERS_CLOSE):
                heapq.heappush(self.queue, (second, 10 ** 6 + details[0], "reverse", details))
        self.traffic.reversals.clear()

    def _write_risk_flags(self):
        """Most flags are looked at within a week. The disposition is known here, because the generator knows the later dates."""
        output, stream = self.bank.output["risk_flag"], self.stream
        for flag in self.bank.risk_flags:
            identifier, rule, journal, number, cif, amount, day, detail, created = flag
            decided = self.index + stream.between(1, 6)
            status, user, moment, note = "OPEN", None, None, None
            if decided < self.last and not stream.chance(60):
                status = "ESCALATED" if stream.chance(120) else "CLEARED"
                second = stream.between(9 * HOUR, 16 * HOUR)
                user, note = BACK_OFFICE, "Sent to compliance" if status == "ESCALATED" else "Explained by the business of the customer"
                moment = f"{self.days.days[decided]} {second // HOUR:02d}:{second // 60 % 60:02d}:{second % 60:02d}"
            output.row(identifier, rule, journal, number, cif, amount, day, status, detail, created, user, moment, note)
        self.bank.risk_flags.clear()

    # ---- office events ------------------------------------------------------------------------

    def on_set_rates(self):
        maker = self.contract.staff("FINANCE")[0]
        for (currency, day), rates in sorted(self.rates.items()):
            if day == self.days.days[self.index]:
                self.services.set_rate(currency, rates, maker)

    def on_treasury(self):
        self.treasury.morning()

    def on_tax(self):
        self.treasury.remit_tax()

    def on_expenses(self):
        self.treasury.book_expenses()

    def on_billers(self):
        self.treasury.pay_billers()

    def on_open_tills(self, is_last):
        seed_teller = self.contract.seed["tills"][0]["userId"] if is_last else None
        self.traffic.seed_teller = seed_teller
        for users in self.traffic.tellers:
            for user in users:
                if user != seed_teller:
                    self.services.open_till(user, self.treasury.till_float)
                    self.services.now += 20

    def on_seed_till(self, user, amount):
        self.services.open_till(user, amount, with_approval=False)

    def on_seed_transfer(self, source, target, amount, maker):
        self.services.transfer(source, target, amount, "TELLER", maker)

    def on_till_difference(self, kind, branch):
        self.differences[branch] = kind

    def on_close_tills(self):
        amounts = {"SHORTAGE": (-90, -20), "OVERAGE": (10, 60), "LARGE_SHORTAGE": (-700, -150)}
        for till in list(self.services.till_of.values()):
            kind = self.differences.pop(till.branch, None)
            difference = self.stream.between(*amounts[kind]) * 1_000 * HUNDREDTHS if kind else 0
            item = self.services.close_till(till, difference)
            self.services.now += 25
            if item and kind != "LARGE_SHORTAGE":
                self.later(self.index + self.stream.between(2, 5), 15 * HOUR, "difference_explained", item)

    def on_difference_explained(self, item):
        self.bank.resolve_exception(item, self.services.now, BACK_OFFICE, "Explained by a recount of the till")

    def on_refused_request(self, outcome):
        source = self.traffic.accounts.draw(self.stream)
        self.services.refused_transfer(source, self._other(source), self.stream.between(60, 240) * MILLION_RUPIAH, self.traffic.teller(source),
                                       outcome)

    def on_reverse(self, *details):
        self.services.reverse(*details, self.stream.pick(("Wrong account", "Wrong amount", "Entered twice")))

    # ---- money for scheduled business ---------------------------------------------------------

    def ensure(self, account, amount):
        """Brings in money from another bank when the account cannot pay what it is about to pay."""
        shortage = amount - self.bank.available(account)
        if shortage > 0:
            step = 50_000 * HUNDREDTHS
            self.services.receive(account, shortage + step - shortage % step)

    def on_fund_instalments(self):
        """Borrowers in good standing have the money on the day an instalment falls due. It is set aside for the end of the day."""
        for account in sorted(self.batches.overdue):
            book = self.batches.overdue[account]
            if not book.loan.weak:
                total = sum(self.batches.instalment_total(book, position)[0] for position in book.due)
                self.ensure(book.settlement, total)
                self.bank.reserved[book.settlement] += total
                book.reserve += total

    def on_catch_up(self, book):
        if book.due:
            total = sum(self.batches.instalment_total(book, position)[0] for position in book.due)
            self.ensure(book.settlement, total + 2 * book.payment)
            if book.account % 2:
                self.services.repay(book, self._staff("LOAN_OFFICER", book.settlement))

    def _other(self, account):
        """Another account that takes part in the traffic of the day."""
        while True:
            other = self.traffic.accounts.draw(self.stream)
            if other != account:
                return other

    def _staff(self, role, account):
        return self.contract.staff(role, self.bank.branch[account])[0]

    # ---- customers and accounts ---------------------------------------------------------------

    def on_open_account(self, account):
        self.services.open_account(account.index)

    def on_first_deposit(self, account, amount):
        self.services.deposit(self.traffic.till(account.index), account.index, amount)

    def on_reactivate(self, account):
        self.services.reactivate(account.index, self._staff("CUSTOMER_SERVICE", account.index))

    def on_large_debit(self, account, amount):
        till = self.traffic.till(account.index)
        if not self.services.withdraw(till, account.index, amount):
            self.services.transfer(account.index, self._other(account.index), amount, "TELLER", till.user)

    def on_restrict(self, account):
        self.services.restrict(account.index, self._staff("CUSTOMER_SERVICE", account.index))

    def on_close(self, account, payout):
        self.services.close(account.index, payout.index, self._staff("CUSTOMER_SERVICE", account.index))

    def on_hold(self, account, release):
        amount = self.bank.available(account.index) // 3
        amount -= amount % (10_000 * HUNDREDTHS)
        if amount > 0:
            hold = self.services.place_hold(account.index, amount, self._staff("CUSTOMER_SERVICE", account.index))
            if release is not None:
                self.later(release, self.stream.between(9 * HOUR, 15 * HOUR), "release_hold", hold)

    def on_release_hold(self, hold):
        self.services.release_hold(hold, self._staff("CUSTOMER_SERVICE", hold[1]))

    # ---- deposits and loans -------------------------------------------------------------------

    def on_place_deposit(self, deposit):
        self.ensure(deposit.linked.index, deposit.principal)
        self.services.place_deposit(deposit, self._staff("TELLER", deposit.linked.index))

    def on_break_deposit(self, deposit):
        if deposit.status == "ACTIVE":
            self.services.break_deposit(deposit, self._staff("TELLER", deposit.account.index))
        else:
            raise Defect("A planned break meets a finished deposit")

    def on_disburse(self, loan):
        self.services.disburse(self.batches.book[loan.account.index], self._staff("LOAN_OFFICER", loan.settlement.index))

    def on_pay_off(self, loan):
        book = self.batches.book[loan.account.index]
        self.bank.reserved[book.settlement] -= book.reserve
        book.reserve = 0
        self.ensure(book.settlement, sum(self.services.payoff_amounts(book)))
        self.services.pay_off(book, self._staff("LOAN_OFFICER", book.settlement))

    # ---- payroll ------------------------------------------------------------------------------

    def _payroll_total(self, salaries):
        return sum(amount for _, amount in salaries) + self.contract.fees["PAYROLL_LINE"] * len(salaries)

    def on_fund_payroll(self, employer, salaries):
        total = self._payroll_total(salaries)
        self.services.receive(employer.index, total + self.stream.between(1, 40) * MILLION_RUPIAH)
        self.bank.reserved[employer.index] += total

    def on_payroll(self, employer, salaries):
        self.bank.reserved[employer.index] -= self._payroll_total(salaries)
        name = f"SALARY-{self.days.days[self.index].strftime('%Y%m')}"
        self.services.pay_salaries(employer.index, salaries, BACK_OFFICE, name)

    # ---- risk stories -------------------------------------------------------------------------

    def on_large_cash(self, account):
        self.services.deposit(self.traffic.till(account.index), account.index, self.stream.between(100, 180) * 5 * MILLION_RUPIAH)

    def on_structuring(self, account):
        """Three deposits of one customer below the threshold that reach it together."""
        for _ in range(3):
            self.services.deposit(self.traffic.till(account.index), account.index, self.stream.between(170, 240) * MILLION_RUPIAH)
            self.services.now += self.stream.between(60, 900)

    def on_velocity(self, account):
        self.ensure(account.index, 10 * MILLION_RUPIAH)
        for _ in range(PLANNED["VELOCITY"]):
            amount = self.stream.between(20, 300) * 500 * HUNDREDTHS
            self.services.pay_merchant(account.index, self.stream.pick(self.traffic.merchants), amount, "MOBILE")
            self.services.now += self.stream.between(15, 90)

    def on_high_risk(self, account):
        amount = self.stream.between(100, 200) * MILLION_RUPIAH
        self.ensure(account.index, amount + MILLION_RUPIAH)
        self.services.transfer(account.index, self._other(account.index), amount, "TELLER", self.traffic.teller(account.index))

    # ---- payments that go wrong ---------------------------------------------------------------

    def _pay_out(self, suffix):
        """An outgoing payment from an account that has the money, to a destination the adapter treats in a special way."""
        for _ in range(500):
            source = self.traffic.accounts.draw(self.stream)
            amount = self.stream.between(5, 60) * 50_000 * HUNDREDTHS
            if self.bank.available(source) > 2 * amount and self.traffic.is_within_limits(source, "MOBILE", amount):
                return self.services.send(source, "BIFAST", amount, f"{self.stream.below(10 ** 8):08d}{suffix}", "MOBILE")
        raise Defect("No account has the money for a planned payment")

    def on_refused_payment(self):
        self._pay_out("999")

    def on_doubtful_payment(self):
        order = self._pay_out("888")
        if self.index < self.last:
            outcome = "REJECTED" if self.stream.chance(400) else "SETTLED"
            self.later(self.index + self.stream.between(1, 3), self.stream.between(9 * HOUR, 12 * HOUR), "resolve_order", order, outcome)

    def on_resolve_order(self, order, outcome):
        self.services.resolve_order(order, outcome, BACK_OFFICE)

    def on_unknown_credit(self):
        """An incoming credit for an account that does not exist or may not be credited."""
        bank, closed_to_credits = self.bank, self._closed_to_credits()
        amount = self.stream.between(2, 160) * 50_000 * HUNDREDTHS
        if self.stream.chance(450) and closed_to_credits:
            account, reason = self.stream.pick(closed_to_credits)
            number = bank.number[account]
        else:
            number, reason = f"9{self.stream.below(10 ** 11):011d}", "ACCOUNT_NOT_FOUND"
        item = self.services.receive_unknown(number, amount, reason)
        if self.index < self.last - 1:
            self.later(self.index + self.stream.between(1, 5), self.stream.between(9 * HOUR, 14 * HOUR), "resolve_suspense", item)

    def _closed_to_credits(self):
        bank, found = self.bank, []
        for account in self.population.accounts:
            index = account.index
            if not bank.open[index] or len(found) == 40:
                continue
            if bank.kind[index] in (LOAN, TERM_DEPOSIT):
                continue
            if bank.currency[index] != self.idr:
                found.append((index, "CURRENCY_MISMATCH"))
            elif bank.status[index] == 3:
                found.append((index, "ACCOUNT_CLOSED"))
            elif bank.restriction[index] in (2, 3):
                found.append((index, "ACCOUNT_RESTRICTED"))
            elif bank.status[index] == 2:
                found.append((index, "ACCOUNT_DORMANT"))
        return found

    def on_resolve_suspense(self, item):
        if item.resolved or self.index == self.last:
            return
        account = self.traffic.accounts.draw(self.stream) if self.stream.chance(600) else None
        self.services.resolve_suspense(item, account, BACK_OFFICE)

    # ---- the core seed ------------------------------------------------------------------------

    def take_over_seed(self):
        """Books the opening journals of the core seed. They carry their own accrual, so they follow the accruals of the day."""
        bank, contract, seed = self.bank, self.contract, self.contract.seed
        accounts = self.seed_accounts
        for journal in seed["journals"]:
            if journal["businessDate"] == seed["businessDate"]:
                continue
            lines = [(contract.branch_index[line["branch"]], line["gl"], accounts[line["accountNo"]] if line["accountNo"] else NO_ACCOUNT,
                      contract.currency_index[line["currency"]], DEBIT if line["drCr"] == "D" else CREDIT, cents(line["amount"]))
                     for line in journal["lines"]]
            context = contract.branch_index[journal["originBranch"]], journal["channel"], journal["maker"], "", ""
            bank.post(journal["txnCode"], self.batches.second, context, lines, journal["narrative"])
        for row in seed["accounts"]:
            account = accounts[row["accountNo"]]
            bank.open[account] = True
            bank.accrued[account], bank.posted[account] = millionths(row["accruedInterest"]), cents(row["accruedPosted"])
