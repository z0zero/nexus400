"""Ordinary business: each call makes exactly one customer transaction of a random kind."""
from .money import HUNDREDTHS
from .prng import Ranges, Weighted
from .services import CHANNEL_USER, RTGS_FROM

MIX = [("qris", 210), ("transfer", 205), ("atm", 130), ("bill", 85), ("send", 100), ("receive", 110), ("deposit", 60), ("withdraw", 45),
       ("virtual_account", 35), ("exchange", 10), ("foreign_transfer", 10)]
COUNTER_KINDS = frozenset(("deposit", "withdraw", "exchange", "foreign_transfer"))
# Hour of the day and its share. Counters are open from 8:10 to 15:45 only.
HOURS = [(7, 25), (8, 60), (9, 100), (10, 120), (11, 115), (12, 100), (13, 90), (14, 90), (15, 75), (16, 60), (17, 50), (18, 45), (19, 40),
         (20, 30)]
COUNTERS_OPEN, COUNTERS_CLOSE = 8 * 3600 + 600, 15 * 3600 + 2700
SMALLEST = 10_000 * HUNDREDTHS
REVERSALS = 4  # per mille of the reversible counter transactions


def rupiah(*ranges):
    return Ranges(*((weight, low * HUNDREDTHS, high * HUNDREDTHS, step * HUNDREDTHS) for weight, low, high, step in ranges))


PURCHASE = rupiah((60, 10_000, 75_000, 500), (32, 75_000, 400_000, 1_000), (8, 400_000, 3_000_000, 5_000))
TRANSFER = rupiah((50, 20_000, 500_000, 5_000), (35, 500_000, 5_000_000, 50_000), (13, 5_000_000, 40_000_000, 250_000),
                  (2, 40_000_000, 400_000_000, 1_000_000))
CASH_MACHINE = rupiah((55, 50_000, 500_000, 50_000), (35, 500_000, 1_500_000, 100_000), (10, 1_500_000, 2_500_000, 100_000))
BILL = rupiah((60, 25_000, 400_000, 50), (35, 400_000, 1_500_000, 50), (5, 1_500_000, 6_000_000, 50))
INCOMING = rupiah((45, 100_000, 1_500_000, 10_000), (38, 1_500_000, 8_000_000, 50_000), (15, 8_000_000, 60_000_000, 250_000),
                  (2, 60_000_000, 600_000_000, 1_000_000))
CASH_IN = rupiah((55, 100_000, 3_000_000, 50_000), (35, 3_000_000, 20_000_000, 100_000), (10, 20_000_000, 90_000_000, 500_000))
CASH_OUT = rupiah((65, 100_000, 3_000_000, 50_000), (30, 3_000_000, 15_000_000, 100_000), (5, 15_000_000, 60_000_000, 500_000))
FOREIGN = Ranges((70, 5_000, 50_000, 500), (25, 50_000, 300_000, 1_000), (5, 300_000, 900_000, 5_000))


class Traffic:
    def __init__(self, services, population, stream):
        self.services, self.bank, self.contract = services, services.bank, services.contract
        self.population, self.stream = population, stream
        self.kinds = Weighted(MIX)
        self.digital_kinds = Weighted((kind, weight) for kind, weight in MIX if kind not in COUNTER_KINDS)
        self.hours = Weighted(HOURS)
        self.billers = [row["billerCode"] for row in self.contract.seed["billers"]]
        self.merchants = [row["merchantId"] for row in self.contract.seed["merchants"]]
        self.limits = self.contract.channel_limits
        self.tellers = [[user for role in ("TELLER", "HEAD_TELLER") for user in self.contract.staff(role, branch)][:2]
                        for branch in range(len(self.contract.branches))]
        self.weighted = [account for account in population.accounts if account.weight]
        self.reversals, self.seed_teller = [], None

    def begin_day(self, leaving):
        """The accounts that take part today. Closed, sleeping, restricted and unopened ones stay out, and those that change today."""
        bank, population = self.bank, self.population
        self.accounts = Weighted([(account.index, account.weight) for account in self.weighted
                                  if bank.is_usable(account.index) and account.index not in leaving])
        self.virtual_accounts = [(number, account.index) for number, _, account, status in population.virtual_accounts
                                 if status == "ACTIVE" and not account.seeded and bank.is_usable(account.index)]
        self.pairs = [(owner.index, foreign.index) for owner, foreign in population.foreign_pairs
                      if bank.is_usable(owner.index) and bank.is_usable(foreign.index)]
        self.foreign = {}
        for _, foreign in self.pairs:
            self.foreign.setdefault(bank.currency[foreign], []).append(foreign)

    def times(self, count, until):
        """Sorted seconds of the day. Business dates that end early use the hours before the end."""
        hours = self.hours if until >= 21 * 3600 else Weighted([(hour, weight) for hour, weight in HOURS if (hour + 1) * 3600 <= until])
        return sorted(hours.draw(self.stream) * 3600 + self.stream.below(3600) for _ in range(count))

    # ---- one transaction ----------------------------------------------------------------------

    def run_one(self):
        """Posts one transaction. An account without enough money receives some instead."""
        self.at_counter = COUNTERS_OPEN <= self.services.now < COUNTERS_CLOSE
        kind = (self.kinds if self.at_counter else self.digital_kinds).draw(self.stream)
        account = self.accounts.draw(self.stream)
        if not getattr(self, kind)(account):
            self.receive(account)

    def amount(self, ranges, source, fee=0, step=5_000 * HUNDREDTHS):
        """At most a quarter of what the account can spend, or 0 when that is too little to bother."""
        amount, room = ranges.draw(self.stream), (self.bank.available(source) - fee) // 4
        if amount > room:
            amount = room - room % step
        return amount if amount >= SMALLEST else 0

    def is_within_limits(self, source, channel, amount):
        per_transaction, daily = self.limits[channel]
        return amount <= per_transaction and self.bank.usage.get((source, channel), 0) + amount <= daily

    def way(self, source, amount, counter=150):
        """Channel and maker of a payment. Amounts above the limits of the channels go to the counter."""
        draw = self.stream.below(1000)
        if draw >= counter or not self.at_counter:
            for channel in (("MOBILE", "WEB") if draw < 800 else ("WEB", "MOBILE")):
                if self.is_within_limits(source, channel, amount):
                    return channel, CHANNEL_USER
        return ("TELLER", self.teller(source)) if self.at_counter else None

    def teller(self, source):
        """Mostly a teller of the branch that keeps the account."""
        branch = self.bank.branch[source]
        if self.stream.chance(60):
            branch = 1 + self.stream.below(len(self.tellers) - 1)
        return self.stream.pick([user for user in self.tellers[branch] if user in self.services.till_of and user != self.seed_teller])

    def receive(self, account):
        self.services.receive(account, INCOMING.draw(self.stream))
        return True

    def qris(self, source):
        amount = self.amount(PURCHASE, source, step=500 * HUNDREDTHS)
        channel = "WEB" if self.stream.chance(80) else "MOBILE"
        return amount and self.is_within_limits(source, channel, amount) and \
            self.services.pay_merchant(source, self.stream.pick(self.merchants), amount, channel)

    def transfer(self, source):
        target, amount = self.accounts.draw(self.stream), self.amount(TRANSFER, source)
        way = amount and target != source and self.way(source, amount)
        journal = way and self.services.transfer(source, target, amount, *way)
        return self._may_be_reversed(journal, "TRF", None, way[1]) if journal and way[0] == "TELLER" else journal

    def _may_be_reversed(self, journal, code, till, maker):
        """Marks a few counter transactions for a reversal later on the same day."""
        if journal and self.stream.chance(REVERSALS):
            self.reversals.append((journal, code, self.bank.last_lines, till, maker))
        return journal

    def virtual_account(self, source):
        if not self.virtual_accounts:
            return None
        number, target = self.stream.pick(self.virtual_accounts)
        amount = self.amount(BILL, source, step=50 * HUNDREDTHS)
        way = amount and target != source and self.way(source, amount, 80)
        return way and self.services.pay_virtual_account(source, number, target, amount, *way)

    def bill(self, source):
        amount = self.amount(BILL, source, self.contract.fees["BILL_PAYMENT"], 50 * HUNDREDTHS)
        way = amount and self.way(source, amount, 100)
        return way and self.services.pay_bill(source, self.stream.pick(self.billers), f"B{self.stream.below(10 ** 9):09d}", amount, *way)

    def atm(self, source):
        amount = self.amount(CASH_MACHINE, source, step=50_000 * HUNDREDTHS)
        return amount >= 50_000 * HUNDREDTHS and self.is_within_limits(source, "ATM", amount) and self.services.atm(source, amount)

    def destination(self):
        """An account number at a synthetic bank that the adapter accepts."""
        return f"{self.stream.below(10 ** 8):08d}{self.stream.below(880):03d}"

    def rail(self, amount):
        if amount >= RTGS_FROM:
            return "RTGS"
        return "SKNBI" if self.stream.chance(90) else "BIFAST"

    def send(self, source):
        amount = self.amount(TRANSFER, source, self.contract.rails["RTGS"]["fee"])
        way = amount and self.way(source, amount, 60)
        return way and self.services.send(source, self.rail(amount), amount, self.destination(), *way)

    def deposit(self, account):
        till, amount = self.till(account), CASH_IN.draw(self.stream)
        return self._may_be_reversed(self.services.deposit(till, account, amount), "DEP", till, till.user)

    def withdraw(self, source):
        till, amount = self.till(source), self.amount(CASH_OUT, source, step=50_000 * HUNDREDTHS)
        journal = amount and self.services.withdraw(till, source, amount)
        return self._may_be_reversed(journal, "WDL", till, till.user)

    def till(self, account):
        return self.services.till_of[self.teller(account)]

    def exchange(self, _):
        """FX deals belong to customers with a foreign currency account, whoever was drawn."""
        if not self.pairs:
            return None
        owner, foreign = self.stream.pick(self.pairs)
        amount, bank = FOREIGN.draw(self.stream), self.bank
        if self.stream.chance(450):
            room = bank.available(foreign) // 3
            amount = min(amount, room - room % 100)
            return amount >= 1_000 and self.services.exchange(foreign, owner, amount, self.teller(owner))
        room = bank.available(owner) // 3
        if self.services.rupiah_for(amount, bank.currency[foreign]) > room:
            return None
        return self.services.exchange(owner, foreign, amount, self.teller(owner))

    def foreign_transfer(self, _):
        """Foreign currency moves at the counter only, because the other channels have no limit for it."""
        if not self.pairs:
            return None
        source = self.stream.pick(self.pairs)[1]
        target = self.stream.pick(self.foreign[self.bank.currency[source]])
        amount = min(FOREIGN.draw(self.stream), self.bank.available(source) // 3)
        return target != source and amount >= 1_000 and self.services.transfer(source, target, amount, "TELLER", self.teller(source))
