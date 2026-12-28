"""Plans customers, accounts, deposits, loans and the scheduled business before the first day is played.

The size of the plan grows with the number of customers and accounts, never with the number of transactions.
"""
import math
from datetime import date

from . import names
from .bankcalendar import plus_months, weekday_on_or_before
from .prng import Ranges, Stream, Weighted

RUPIAH = 100
BRANCH_WEIGHTS = [(1, 45), (2, 35), (3, 20)]
INDIVIDUAL_BALANCE = Ranges((450, 200_000, 3_000_000, 50_000), (300, 3_000_000, 15_000_000, 100_000),
                            (170, 15_000_000, 75_000_000, 500_000), (70, 75_000_000, 400_000_000, 1_000_000),
                            (10, 400_000_000, 2_500_000_000, 10_000_000))
CORPORATE_BALANCE = Ranges((50, 20_000_000, 200_000_000, 1_000_000), (40, 200_000_000, 1_000_000_000, 10_000_000),
                           (10, 1_000_000_000, 5_000_000_000, 50_000_000))
FOREIGN_BALANCE = Ranges((60, 10_000, 200_000, 100), (30, 200_000, 2_000_000, 500), (10, 2_000_000, 15_000_000, 10_000))
PLACEMENT = Ranges((50, 8_000_000, 50_000_000, 1_000_000), (35, 50_000_000, 250_000_000, 5_000_000),
                   (15, 250_000_000, 2_000_000_000, 50_000_000))
BORROWED = Ranges((40, 5_000_000, 50_000_000, 1_000_000), (45, 50_000_000, 200_000_000, 5_000_000),
                  (15, 200_000_000, 500_000_000, 10_000_000))
SALARY = Ranges((50, 4_000_000, 8_000_000, 50_000), (38, 8_000_000, 18_000_000, 100_000), (12, 18_000_000, 45_000_000, 500_000))
# One percent of the accounts makes more than a quarter of the traffic.
ACTIVITY = Weighted([(400, 10), (60, 90), (12, 300), (2, 600)])
EMPLOYEES = 160
SECONDS = 3600


class Customer:
    __slots__ = ("branch", "corporate", "risk", "status", "opened", "name", "cif", "primary")

    def __init__(self, branch, corporate, risk, opened, status="ACTIVE"):
        self.branch, self.corporate, self.risk, self.opened, self.status = branch, corporate, risk, opened, status
        self.name = self.cif = self.primary = None


class Account:
    """An account as it stands when the history begins. index is its position in account number order."""

    __slots__ = ("customer", "branch", "product", "currency", "opened", "minute", "opening", "last", "status", "restriction", "closed",
                 "weight", "number", "index", "seeded")

    def __init__(self, customer, product, currency, opened, opening=0, last=None, minute=0):
        self.customer, self.branch, self.product, self.currency = customer, customer.branch, product, currency
        self.opened, self.opening, self.last, self.minute = opened, opening, last or opened, minute
        self.status, self.restriction, self.closed, self.weight = "ACTIVE", "NONE", None, 0
        self.number, self.index, self.seeded = None, None, False


class Deposit:
    __slots__ = ("account", "linked", "product", "principal", "start", "maturity", "instruction", "status", "rollovers", "in_history")

    def __init__(self, account, linked, product, principal, start, instruction, in_history):
        self.account, self.linked, self.product, self.principal, self.start = account, linked, product, principal, start
        self.maturity = plus_months(date.fromordinal(start), product.term).toordinal()
        self.instruction, self.status, self.rollovers, self.in_history = instruction, "ACTIVE", 0, in_history


class Loan:
    __slots__ = ("account", "settlement", "principal", "months", "start", "weak", "in_history")

    def __init__(self, account, settlement, principal, months, start, weak, in_history):
        self.account, self.settlement, self.principal, self.months, self.start = account, settlement, principal, months, start
        self.weak, self.in_history = weak, in_history


class Population:
    def __init__(self, contract, profile):
        self.contract, self.profile, self.history = contract, profile, contract.history
        self.customers, self.accounts, self.deposits, self.loans, self.employers, self.virtual_accounts = [], [], [], [], [], []
        self.agenda = [[] for _ in self.history.days]
        self.opening = self.history.opening.toordinal()
        self.last_day = len(self.history.days) - 1
        self._add_seed()
        self._add_customers()
        self._add_primary_accounts()
        self._assign_roles()
        self._add_secondary_accounts()
        self._number()
        self._add_virtual_accounts()
        self._add_payrolls()
        self._plan_service_events()
        self._plan_stories()
        for events in self.agenda:
            events.sort(key=lambda event: event[:2])

    def stream(self, *purpose):
        return Stream(self.profile.seed, *purpose)

    def plan(self, day, second, kind, *details):
        """Puts an event on the agenda. The position breaks ties, so that sorting never compares the details."""
        self.agenda[day].append((second, len(self.agenda[day]), kind, details))

    # ---- the core seed ------------------------------------------------------------------------

    def _add_seed(self):
        """The customers and accounts of the core seed are part of every profile. They join on the last date before the open one."""
        contract, seed = self.contract, self.contract.seed
        by_cif = {}
        for row in seed["customers"]:
            customer = Customer(contract.branch_index[row["branch"]], row["type"] == "CORPORATE", row["riskRating"],
                                date.fromisoformat(row["openedOn"]).toordinal(), row["status"])
            customer.name, customer.cif = row["name"], row["cifNo"]
            by_cif[customer.cif] = customer
            self.customers.append(customer)
        for row in seed["accounts"]:
            account = Account(by_cif[row["cifNo"]], contract.product_index[row["productCode"]], contract.currency_index[row["currency"]],
                              date.fromisoformat(row["openedOn"]).toordinal(), last=date.fromisoformat(row["lastCustomerTxnOn"]).toordinal())
            account.number, account.status, account.restriction, account.seeded = row["accountNo"], row["status"], row["restriction"], True
            self.accounts.append(account)

    # ---- customers and their first account ----------------------------------------------------

    def _add_customers(self):
        stream, history = self.stream("customers"), self.history
        branches, risks = Weighted(BRANCH_WEIGHTS), Weighted([("LOW", 900), ("MEDIUM", 80), ("HIGH", 20)])
        total = self.profile.customers - len(self.customers)
        joining, leavers = share(total, 40, 2), share(total, 10, 1)
        corporates = share(total, 80, 5)
        self.joiners, self.established = [], []
        start = date(2015, 1, 5).toordinal()
        for number in range(total):
            corporate = number < corporates
            risk = "HIGH" if number == 0 else risks.draw(stream)
            branch = branches.draw(stream)
            if total - number <= joining:
                day = stream.between(3, self.last_day - 10)
                customer = Customer(branch, corporate, risk, history.ordinals[day])
                self.joiners.append((customer, day))
            else:
                age = min(stream.unit(), stream.unit() + 0.15) * (self.opening - start)
                opened = weekday(self.opening - int(age))
                customer = Customer(branch, corporate, risk, opened)
                if corporates <= number < corporates + leavers:
                    customer.status = "INACTIVE"
                else:
                    self.established.append(customer)
            self.customers.append(customer)

    def _add_primary_accounts(self):
        stream, contract = self.stream("primary accounts"), self.contract
        savings, giro = contract.product_index["SAV-REG"], contract.product_index["GIR-REG"]
        self.primaries = []
        for customer in self.established:
            product = giro if customer.corporate or stream.chance(80) else savings
            table = CORPORATE_BALANCE if customer.corporate else INDIVIDUAL_BALANCE
            balance = (table.draw(stream) + stream.below(50_000)) * RUPIAH
            account = Account(customer, product, contract.idr, customer.opened, balance, self._recent(stream, customer.opened))
            account.weight = ACTIVITY.draw(stream)
            customer.primary = account
            self.primaries.append(account)
        self.accounts += self.primaries
        for customer, day in self.joiners:
            second = stream.between(9 * SECONDS, 13 * SECONDS)
            account = Account(customer, giro if customer.corporate else savings, contract.idr, customer.opened, minute=second)
            account.weight = ACTIVITY.draw(stream)
            customer.primary = account
            self.accounts.append(account)
            amount = (500 if customer.corporate else 1) * stream.between(2, 60) * 50_000 * RUPIAH
            self.plan(day, second, "OPEN_ACCOUNT", account)
            self.plan(day, second + 600, "FIRST_DEPOSIT", account, amount)

    def _recent(self, stream, opened):
        """A last transaction date that keeps the account active up to the business date."""
        return max(opened, weekday(self.opening - stream.below(100)))

    # ---- special roles ------------------------------------------------------------------------

    def _assign_roles(self):
        """Gives some of the individual accounts a special state. Those accounts stay out of the ordinary traffic."""
        stream = self.stream("roles")
        queue = stream.shuffled([account for account in self.primaries if not account.customer.corporate])
        total = len(queue)

        def take(per_mille, minimum):
            return [queue.pop() for _ in range(share(total, per_mille, minimum))]

        inactive, dormant = self._day_limits()
        day_span = self.history.ordinals[-2] - self.history.ordinals[0]
        for group, status, low, high in ((take(25, 2), "INACTIVE", inactive, dormant - 400), (take(15, 2), "DORMANT", dormant, dormant + 1500)):
            for account in group:
                self._sleep(account, status, self.opening - stream.between(low, high))
        # These cross a limit during the history: the last transaction is that many days old on some date before the last end of day.
        for group, limit, status in ((take(6, 1), inactive, "ACTIVE"), (take(3, 1), dormant, "INACTIVE")):
            for account in group:
                self._sleep(account, status, self.history.ordinals[0] + stream.between(5, day_span) - limit)
        self.reactivated = take(3, 1)
        for account in self.reactivated:
            self._sleep(account, "INACTIVE", self.opening - stream.between(inactive, dormant - 400))
            account.opening = stream.between(40, 90) * 1_000_000 * RUPIAH
        for account in take(5, 1):
            account.weight, account.opening, account.status = 0, 0, "CLOSED"
            account.closed = weekday(self.opening - stream.between(30, 600))
            account.opened = account.customer.opened = min(account.opened, weekday(account.closed - 400))
            account.last = account.closed
        for per_mille, restriction in ((5, "DEBIT"), (2, "CREDIT"), (1, "ALL")):
            for account in take(per_mille, 1):
                account.weight, account.restriction = 0, restriction
        self.restricted_later, self.closing = take(1, 1), take(4, 2)
        self.weak_borrowers = take(8, 1)
        for account in self.weak_borrowers:
            account.weight, account.opening = 0, stream.between(2, 9) * 50_000 * RUPIAH
        self.held = take(5, 3)
        self.salaried = queue[:share(total, 450, 10)]
        self.savers = queue + self.held
        self.corporates = [account for account in self.primaries if account.customer.corporate]

    def _day_limits(self):
        """Distance in days after which an account becomes inactive and dormant. The last transaction date is day 1."""
        row = next(row for row in self.contract.product_rows if row["code"] == "SAV-REG")
        return row["inactiveAfterDays"], row["dormantAfterDays"]

    @staticmethod
    def _sleep(account, status, last):
        last = weekday(last)
        account.weight, account.status, account.last = 0, status, last
        account.opened = account.customer.opened = min(account.opened, last)

    # ---- foreign currency, deposits, loans and second accounts --------------------------------

    def _add_secondary_accounts(self):
        total = self.profile.accounts - len(self.accounts)
        foreign, deposits, loans = total * 22 // 100, total * 34 // 100, total * 26 // 100
        borrowers = self.stream("borrowers").shuffled(self.savers + self.corporates)
        loans = min(loans, len(borrowers))
        self.foreign_pairs = []
        self._add_foreign(foreign)
        self._add_deposits(deposits)
        self._add_loans(loans, borrowers)
        self._add_second_accounts(total - foreign - deposits - loans)

    def _add_foreign(self, count):
        stream, contract = self.stream("foreign accounts"), self.contract
        product = contract.product_index["SAV-FCY"]
        currencies = Weighted([(contract.currency_index[code], weight) for code, weight in (("USD", 55), ("SGD", 30), ("EUR", 15))])
        owners = stream.shuffled(self.savers + self.corporates)
        for number in range(count):
            owner = owners[number % len(owners)]
            currency = contract.currency_index[("USD", "SGD", "EUR")[number]] if number < 3 else currencies.draw(stream)
            opened = self._later(stream, owner)
            account = Account(owner.customer, product, currency, opened, FOREIGN_BALANCE.draw(stream) + stream.below(100),
                              self._recent(stream, opened))
            self.foreign_pairs.append((owner, account))
            self.accounts.append(account)

    def _later(self, stream, owner):
        """An opening date between that of the first account and the history."""
        return max(owner.opened, weekday(owner.opened + stream.below(self.opening - owner.opened + 1)))

    def _add_deposits(self, count):
        stream, contract, opening = self.stream("term deposits"), self.contract, self.opening
        products = Weighted([("TD-01M", 35), ("TD-03M", 30), ("TD-06M", 20), ("TD-12M", 15)])
        instructions = Weighted([("PAYOUT", 40), ("ROLLOVER_PRINCIPAL", 40), ("ROLLOVER_ALL", 20)])
        owners = stream.shuffled(self.savers + self.corporates)
        in_history = share(count, 350, 1)
        for number in range(count):
            linked = owners[number % len(owners)]
            product, instruction = contract.product(products.draw(stream)), instructions.draw(stream)
            if number < 6:  # every instruction meets a maturity, also in the smallest profile
                product, instruction = contract.product("TD-01M"), ("PAYOUT", "ROLLOVER_PRINCIPAL", "ROLLOVER_ALL")[number % 3]
            elif number == 6:
                product = contract.product("TD-12M")
            principal, planned = PLACEMENT.draw(stream) * RUPIAH, count - number <= in_history
            if planned:
                day, second = stream.between(2, self.last_day - 6), stream.between(9 * SECONDS, 14 * SECONDS)
                start = self.history.ordinals[day]
            else:
                second, start = 0, opening
                if number != 6:
                    start = weekday(opening - stream.below(product.term * 30))
                    if plus_months(date.fromordinal(start), product.term).toordinal() <= opening:
                        start = opening
            account = Account(linked.customer, contract.product_index[product.code], contract.idr, start, 0 if planned else principal,
                              minute=second)
            linked.opened = linked.customer.opened = min(linked.opened, start)
            deposit = Deposit(account, linked, product, principal, start, instruction, planned)
            self.accounts.append(account)
            self.deposits.append(deposit)
            if planned:
                self.plan(day, second, "PLACE_DEPOSIT", deposit)
        breakable = [deposit for deposit in self.deposits if deposit.product.term == 12 and deposit.maturity > self.history.ordinals[-1]
                     and not deposit.in_history]
        for deposit in breakable[:share(count, 15, 1)]:
            self.plan(stream.between(10, self.last_day - 3), stream.between(10 * SECONDS, 14 * SECONDS), "BREAK_DEPOSIT", deposit)

    def _add_loans(self, count, borrowers):
        stream, contract, opening = self.stream("loans"), self.contract, self.opening
        product = contract.product_index["LN-ANN"]
        terms = Weighted([(6, 5), (12, 25), (24, 30), (36, 25), (48, 8), (60, 7)])
        in_history, weak = share(count, 120, 1), self.weak_borrowers[:count // 2]
        settled = []
        for number in range(count):
            settlement = weak[number] if number < len(weak) else borrowers[number - len(weak)]
            planned, months = count - number <= in_history, terms.draw(stream)
            principal = BORROWED.draw(stream) * RUPIAH
            if number < len(weak):  # an instalment these accounts cannot pay
                months, principal = min(months, 24), max(principal, 20_000_000 * RUPIAH)
            if planned:
                day, second = stream.between(2, self.last_day - 4), stream.between(9 * SECONDS, 14 * SECONDS)
                start = self.history.ordinals[day]
            else:
                second = 0
                if number == len(weak):  # ends during the history, also in the smallest profile
                    months, start = 12, plus_months(self.history.opening, -10).toordinal()
                else:
                    start = plus_months(self.history.opening, -stream.below(months)).toordinal() - stream.below(27)
                start = weekday(start)
                if plus_months(date.fromordinal(start), months).toordinal() <= opening:
                    start = opening
            account = Account(settlement.customer, product, contract.idr, start, minute=second)
            settlement.opened = settlement.customer.opened = min(settlement.opened, start)
            loan = Loan(account, settlement, principal, months, start, number < len(weak), planned)
            self.accounts.append(account)
            self.loans.append(loan)
            if planned:
                self.plan(day, second, "DISBURSE", loan)
            elif not loan.weak and plus_months(date.fromordinal(start), months).toordinal() > self.history.ordinals[-1]:
                settled.append(loan)
        for loan in settled[:share(count, 10, 1)]:
            self.plan(stream.between(8, self.last_day - 3), stream.between(10 * SECONDS, 14 * SECONDS), "PAY_OFF", loan)

    def _add_second_accounts(self, count):
        stream, contract = self.stream("second accounts"), self.contract
        savings, giro = contract.product_index["SAV-REG"], contract.product_index["GIR-REG"]
        owners = stream.shuffled(self.savers + self.corporates)
        for number in range(count):
            owner = owners[number % len(owners)]
            opened = self._later(stream, owner)
            account = Account(owner.customer, giro if stream.chance(300) else savings, contract.idr, opened,
                              (INDIVIDUAL_BALANCE.draw(stream) + stream.below(50_000)) * RUPIAH, self._recent(stream, opened))
            account.weight = ACTIVITY.draw(stream)
            self.accounts.append(account)

    # ---- numbers ------------------------------------------------------------------------------

    def _number(self):
        """Numbers follow the opening order inside each series and continue after the core seed."""
        contract, stream = self.contract, self.stream("names")
        self.series = {}
        for customer in self.customers:
            if customer.cif:
                self._used(f"CIF-{customer.cif[:3]}", int(customer.cif[3:]))
        for account in self.accounts:
            if account.number:
                self._used(f"{account.number[:3]}-{account.number[3:6]}", int(account.number[6:]))
        for customer in sorted((c for c in self.customers if not c.cif), key=lambda c: (c.branch, c.opened)):
            code = contract.branch_codes[customer.branch]
            customer.cif = f"{code}{self._next(f'CIF-{code}'):07d}"
            customer.name = names.customer_name(stream, customer.cif, customer.corporate)
        for account in sorted((a for a in self.accounts if not a.number), key=lambda a: (a.branch, a.opened, a.minute)):
            prefix = contract.branch_codes[account.branch], contract.products[account.product].account_class
            account.number = f"{prefix[0]}{prefix[1]}{self._next('-'.join(prefix)):06d}"
        self.customers.sort(key=lambda customer: customer.cif)
        self.accounts.sort(key=lambda account: account.number)
        for index, account in enumerate(self.accounts):
            account.index = index
        self.deposits.sort(key=lambda deposit: deposit.account.index)
        self.loans.sort(key=lambda loan: loan.account.index)

    def _used(self, series, number):
        self.series[series] = max(self.series.get(series, 0), number)

    def _next(self, series):
        self.series[series] = number = self.series.get(series, 0) + 1
        return number

    def _add_virtual_accounts(self):
        contract = self.contract
        by_number = {account.number: account for account in self.accounts if account.seeded}
        for row in contract.seed["virtualAccounts"]:
            self.virtual_accounts.append((row["vaNo"], row["name"], by_number[row["accountNo"]], row["status"]))
            self._used(f"VA-{row['vaNo'][2:5]}", int(row["vaNo"][5:]))
        # Not the first two companies: the first is the rated customer of the stories.
        owners = self.corporates[1::2]
        for number, account in enumerate(sorted(owners, key=lambda account: account.index)):
            code = contract.branch_codes[account.branch]
            status = "CLOSED" if number % 33 == 1 else "ACTIVE"
            self.virtual_accounts.append((f"88{code}{self._next(f'VA-{code}'):09d}", f"{account.customer.name} invoices", account, status))
        self.virtual_accounts.sort(key=lambda row: row[0])

    # ---- scheduled business -------------------------------------------------------------------

    def _add_payrolls(self):
        """Employers are companies. Each pays its people on every payday and is funded by an incoming transfer the day before."""
        stream = self.stream("payroll")
        groups = max(2, math.ceil(len(self.salaried) / EMPLOYEES))
        employers = self.corporates[::2][:groups]
        average, position = len(self.salaried) // groups, 0
        for number, employer in enumerate(employers):
            if number % 2 == 0:
                swing = stream.below(average // 2 + 1) if number + 1 < groups else 0
            size = average + (swing if number % 2 == 0 else -swing)
            staff = self.salaried[position:position + size] if number + 1 < groups else self.salaried[position:]
            position += size
            self.employers.append((employer, [(account.index, SALARY.draw(stream) * RUPIAH) for account in staff]))
        for payday in self.history.paydays():
            for employer in self.employers:
                self.plan(payday - 1, stream.between(10 * SECONDS, 15 * SECONDS), "FUND_PAYROLL", *employer)
                self.plan(payday, stream.between(8 * SECONDS + 1800, 11 * SECONDS), "PAYROLL", *employer)

    def _plan_service_events(self):
        stream, last = self.stream("services"), self.last_day
        office = 9 * SECONDS, 14 * SECONDS
        for account in self.reactivated:
            day, second = stream.between(6, last - 1), stream.between(*office)
            self.plan(day, second, "REACTIVATE", account)
            self.plan(day, second + 1800, "LARGE_DEBIT", account, stream.between(10, 24) * 1_000_000 * RUPIAH)
        for account in self.restricted_later:
            self.plan(stream.between(5, last - 1), stream.between(*office), "RESTRICT", account)
        for account in self.closing:
            payout = stream.pick(self.salaried)
            self.plan(stream.between(8, last - 2), stream.between(*office), "CLOSE", account, payout)
        for number, account in enumerate(self.held):
            day = stream.between(1, last - 2)
            release = None if number % 3 == 0 else stream.between(day + 1, last - 1)
            self.plan(day, stream.between(*office), "HOLD", account, release)

    def _plan_stories(self):
        """Events that every profile must contain, in numbers that grow with the profile."""
        stream, last, count = self.stream("stories"), self.last_day, self.profile.transactions
        rated = [account for account in self.corporates if account.customer.risk == "HIGH"]
        for kind, number, owners in (("LARGE_CASH", count // 20_000, self.corporates), ("STRUCTURING", count // 40_000, self.corporates[1:]),
                                     ("VELOCITY", count // 40_000, self.savers), ("HIGH_RISK", count // 40_000, rated)):
            for _ in range(max(1, number)):
                self.plan(stream.between(4, last - 4), stream.between(9 * SECONDS, 13 * SECONDS), kind, stream.pick(owners))
        for kind, number in (("DOUBTFUL_PAYMENT", max(4, count // 6_000)), ("REFUSED_PAYMENT", max(2, count // 1_500)),
                             ("UNKNOWN_CREDIT", max(4, count // 2_500))):
            for position in range(number):
                # The last one falls on the open business date, so that an open item is left.
                day = last if position == number - 1 else stream.between(2, last)
                self.plan(day, stream.between(9 * SECONDS, 14 * SECONDS), kind)
        for offset, kind in enumerate(("SHORTAGE", "OVERAGE", "LARGE_SHORTAGE")):
            self.plan(8 + 17 * offset, 11 * SECONDS, "TILL_DIFFERENCE", kind, 1 + offset)


def weekday(ordinal):
    """The day itself or the Friday before a weekend. Dates before the history know no holidays."""
    return weekday_on_or_before(date.fromordinal(ordinal)).toordinal()


def share(total, per_mille, minimum):
    return max(minimum, total * per_mille // 1000)
