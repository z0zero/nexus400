"""The contract as the verifier reads it, and the formulas of SPEC sections 1, 6 and 7.

Money is an integer in hundredths, accruals and rates are integers in millionths.
"""
import calendar
import json
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Context, Decimal
from pathlib import Path

HEAD_OFFICE = "000"
IDR = "IDR"
# Holidays of the last quarter of 2025, which the contract calendar does not cover.
EARLIER_HOLIDAYS = ("2025-12-25", "2025-12-26")
EXACT = Context(prec=63, rounding=ROUND_HALF_UP)


def money(text):
    """Hundredths of a text with exactly two decimals."""
    if text[-3] != ".":
        raise ValueError(text)
    return int(text.replace(".", ""))


def six(text):
    if text[-7] != ".":
        raise ValueError(text)
    return int(text.replace(".", ""))


def show(value):
    sign, value = "-" if value < 0 else "", abs(value)
    return f"{sign}{value // 100}.{value % 100:02d}"


def rounded(numerator, denominator):
    """Half away from zero for a non-negative fraction."""
    quotient, rest = divmod(numerator, denominator)
    return quotient + (1 if 2 * rest >= denominator else 0)


def to_unit(numerator, denominator, unit):
    return rounded(numerator, denominator * unit) * unit


def add_months(day, months):
    years, month = divmod(day.month - 1 + months, 12)
    year = day.year + years
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def instalment_plan(principal, rate, months):
    """Payment and [(principal, interest)] in hundredths, computed with decimals as in SPEC section 7."""
    amount, places = Decimal(principal) / 100, Decimal("1E-12")
    monthly = EXACT.divide(Decimal(rate) / 10 ** 6, Decimal(1200)).quantize(places, ROUND_HALF_UP, EXACT)
    growth = Decimal(1)
    for _ in range(months):
        growth = EXACT.multiply(growth, 1 + monthly).quantize(places, ROUND_HALF_UP, EXACT)
    whole = Decimal(1)
    numerator = EXACT.multiply(EXACT.multiply(amount, monthly), growth).quantize(Decimal("1E-6"), ROUND_HALF_UP, EXACT)
    payment = EXACT.divide(numerator, growth - 1).quantize(whole, ROUND_HALF_UP, EXACT)
    rows, outstanding = [], amount
    for number in range(1, months + 1):
        interest = EXACT.multiply(outstanding, monthly).quantize(whole, ROUND_HALF_UP, EXACT)
        part = outstanding if number == months else payment - interest
        rows.append((int(part * 100), int(interest * 100)))
        outstanding -= part
    return int(payment * 100), rows


class Rules:
    def __init__(self, contracts):
        folder = Path(contracts)

        def read(name):
            return json.loads((folder / name).read_text(encoding="utf-8"))

        self.catalogue = {name: read(f"catalog/{name}.json") for name in
                          ("branches", "calendar", "currencies", "gl-accounts", "limits", "operations", "parameters", "products", "roles",
                           "txn-codes")}
        self.seed = read("fixtures/seed-core.json")
        catalogue = self.catalogue
        self.units = {row["code"]: 10 ** (2 - row["postingScale"]) for row in catalogue["currencies"]["currencies"]}
        self.gl = {row["code"]: row for row in catalogue["gl-accounts"]["accounts"]}
        self.central = {code for code, row in self.gl.items() if row["centralised"]}
        self.control = {code for code, row in self.gl.items() if row.get("control")}
        self.manual = {code for code, row in self.gl.items() if row["manual"]}
        self.codes = {row["code"]: row for row in catalogue["txn-codes"]["txnCodes"]}
        self.initiated = {code for code, row in self.codes.items() if row["customerInitiated"]}
        self.products = {row["code"]: row for row in catalogue["products"]["products"]}
        self.operations = {row["code"]: row for row in catalogue["operations"]["operations"]}
        self.approvers = catalogue["operations"]["approverRoles"]
        self.roles = {row["code"]: row for row in catalogue["roles"]["roles"]}
        self.users = {row["userId"]: row for row in self.seed["users"]}
        self._limits(catalogue["limits"])
        self._parameters({row["key"]: row["value"] for row in catalogue["parameters"]["parameters"]})
        self.holidays = {date.fromisoformat(day) for day in (*EARLIER_HOLIDAYS, *(row["date"] for row in catalogue["calendar"]["holidays"]))}

    def _limits(self, limits):
        self.fees = {(row["code"], row["currency"]): money(row["amount"]) for row in limits["fees"]}
        self.rails = {row["rail"]: {**row, "low": money(row["minAmount"]), "high": money(row["maxAmount"]), "cost": money(row["fee"])}
                      for row in limits["rails"]}
        self.channel_limits = {(row["channel"], row["operation"], row["currency"]): (money(row["perTransaction"]), money(row["daily"]))
                               for row in limits["channelLimits"]}
        self.authority = {(role, currency): money(amount) for currency, roles in limits["roleAuthority"].items()
                          for role, amount in roles.items()}
        self.till_authority = {role: money(amount) for role, amount in limits["tillDifferenceAuthority"].items()}

    def _parameters(self, values):
        self.tax_rate, self.tax_free = six(values["tax.interest.ratePercent"]), money(values["tax.interest.exemptUpTo"])
        self.large_cash, self.high_risk = money(values["risk.largeCash.idr"]), money(values["risk.highRiskCif.idr"])
        self.velocity, self.reactivated = int(values["risk.velocity.count"]), money(values["risk.reactivated.idr"])

    # ---- dates --------------------------------------------------------------------------------

    def is_business_day(self, day):
        return day.weekday() < 5 and day not in self.holidays

    def next_business_day(self, day):
        day += timedelta(days=1)
        while not self.is_business_day(day):
            day += timedelta(days=1)
        return day

    # ---- interest -----------------------------------------------------------------------------

    def tax(self, gross, currency, base):
        if currency == IDR and base <= self.tax_free:
            return 0
        return to_unit(gross * self.tax_rate, 100 * 10 ** 6, self.units[currency])

    def tiers(self, product):
        """[(minimum balance, rate)] from the highest tier down."""
        tiers = [(money(tier["minBalance"]), six(tier["rate"])) for tier in self.products[product].get("rateTiers", ())]
        return sorted(tiers, reverse=True)

    @staticmethod
    def interest(balance, rate, days):
        """round6 of balance * rate * days / 36500 in millionths: hundredths times millionths of a percent."""
        return rounded(balance * rate * days, 100 * 36500)

    def posted(self, accrued, currency):
        return to_unit(accrued, 10 ** 4, self.units[currency])

    # ---- people -------------------------------------------------------------------------------

    def role(self, user):
        return self.users[user]["role"]

    def is_branch_scoped(self, user):
        return self.roles[self.role(user)]["scope"] == "BRANCH"

    def may(self, user, operation):
        return self.operations[operation]["permission"] in self.roles[self.role(user)]["permissions"]

    def channel_limit(self, channel, operation, currency):
        return self.channel_limits.get((channel, operation, currency)) or self.channel_limits.get((channel, "*", currency))
