#!/usr/bin/env python3
"""Build the golden vectors for the pure banking rules.

Writes tools/rules/vectors.json (money and rates as decimal strings, any engine can read it) and
native/ibmi/tests/rules/nxrulev.rpgleinc (the same vectors as RPG calls for program NXRULET).
The expected values come from contracts/SPEC.md sections 1, 6, 7 and 8 and use nothing from an engine.

Usage: python3 tools/rules/build_vectors.py [--check]
"""
import calendar
import json
import pathlib
import sys
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal, localcontext

ROOT = pathlib.Path(__file__).resolve().parents[2]
JSON_OUT = ROOT / "tools" / "rules" / "vectors.json"
RPG_OUT = ROOT / "native" / "ibmi" / "tests" / "rules" / "nxrulev.rpgleinc"
D = Decimal
# Exact products reach 59 digits. The remaining digits keep quotients far beyond 12 decimals.
PRECISION = 120

# The rules hold these scales as constants, the seed fills table CURRENCY from the same catalogue. A new currency
# gets a vector here, which fails until the rule knows it.
CURRENCIES = json.loads((ROOT / "contracts" / "catalog" / "currencies.json").read_text(encoding="utf-8"))["currencies"]
SCALES = {currency["code"]: currency["postingScale"] for currency in CURRENCIES}
TIERS = [("0.00", "0.500000"), ("10000000.00", "1.500000"), ("100000000.00", "2.250000")]
# A fixed calendar for the tests. It is not the operational calendar of contracts/catalog.
HOLIDAYS = [
    "2026-01-01", "2026-01-16", "2026-02-16", "2026-02-17", "2026-03-18", "2026-03-19", "2026-03-20",
    "2026-03-23", "2026-03-24", "2026-04-03", "2026-05-01", "2026-05-31", "2026-06-01", "2026-12-24",
    "2026-12-25", "2027-01-01",
]
HOLIDAY_DATES = [date.fromisoformat(text) for text in HOLIDAYS]
HOLIDAY_SET = set(HOLIDAY_DATES)


def half_up(value, places):
    return value.quantize(D(1).scaleb(-places), rounding=ROUND_HALF_UP)


def interest_quotient(balance, rate, days):
    return balance * rate * days / D(36500) if balance > 0 and days > 0 else D(0)


def add_months(day, months):
    index = day.month - 1 + months
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def is_business_day(day, holidays=HOLIDAY_SET):
    return day.weekday() < 5 and day not in holidays


def next_business_day(day):
    day += timedelta(days=1)
    while not is_business_day(day):
        day += timedelta(days=1)
    return day


def tier_rate(balance):
    floors = [(D(floor), D(rate)) for floor, rate in TIERS if D(floor) <= balance]
    return max(floors)[1] if floors else D(0)


def interest_tax(gross, rate, currency, base, exempt_up_to):
    if currency == "IDR" and base <= exempt_up_to:
        return D(0)
    return half_up(gross * rate / 100, SCALES[currency])


def periodic_rate(rate):
    return half_up(rate / D(1200), 12)


def annuity(principal, rate, months, scale):
    if months < 1:
        return D(0)
    if rate == 0:
        return half_up(principal / months, scale)
    periodic, factor = periodic_rate(rate), D(1)
    for _ in range(months):
        factor = half_up(factor * (1 + periodic), 12)
    return half_up(half_up(principal * periodic * factor, 6) / (factor - 1), scale)


def build_schedule(principal, rate, months, start, scale):
    """Rows of (due date, principal, interest), or None when the terms cannot be amortised."""
    if principal <= 0 or rate < 0 or not 1 <= months <= 360:
        return None
    payment, left, rows = annuity(principal, rate, months, scale), principal, []
    for number in range(1, months + 1):
        interest = half_up(left * periodic_rate(rate), scale)
        part = left if number == months else payment - interest
        if not 0 < part <= left:
            return None
        rows.append((add_months(start, number), part, interest))
        left -= part
    return payment, rows


def schedule_summary(*terms):
    payment, rows = build_schedule(*terms)
    return (len(rows), payment, sum(row[1] for row in rows), sum(row[2] for row in rows), rows[-1][1], rows[-1][0])


def schedule_refused(*terms):
    assert build_schedule(*terms) is None, terms
    return ()


def rounding_refused(amount, scale):
    assert scale not in SCALES.values(), scale
    return ()


MONEY, RATE, FACTOR, ACCRUAL = ("decimal", 2), ("decimal", 6), ("decimal", 12), ("decimal", 6)
RAW, INT, DAY, FLAG, TEXT = ("decimal", None), ("int", None), ("date", None), ("flag", None), ("text", None)
LOAN = {"principal": MONEY, "annualRate": RATE, "termMonths": INT, "startDate": DAY, "scale": INT}

# rule: (RPG test procedure, inputs, outputs, rule function)
RULES = {
    "postingScale": ("vecPostingScale", {"currency": TEXT}, {"scale": INT}, lambda code: SCALES.get(code, -1)),
    "round": ("vecRound", {"amount": RAW, "scale": INT}, {"rounded": MONEY}, half_up),
    "roundRefused": ("vecRoundRefused", {"amount": RAW, "scale": INT}, {}, rounding_refused),
    "round6": ("vecRound6", {"amount": RAW}, {"rounded": ACCRUAL}, lambda value: half_up(value, 6)),
    "round12": ("vecRound12", {"amount": RAW}, {"rounded": FACTOR}, lambda value: half_up(value, 12)),
    "isAtScale": ("vecAtScale", {"amount": RAW, "scale": INT}, {"atScale": FLAG},
                  lambda value, scale: value == half_up(value, scale)),
    "tierRate": ("vecTierRate", {"balance": MONEY}, {"rate": RATE}, tier_rate),
    "simpleInterest": ("vecInterest", {"balance": MONEY, "annualRate": RATE, "days": INT}, {"interest": ACCRUAL},
                       lambda *terms: half_up(interest_quotient(*terms), 6)),
    "postedDelta": ("vecPostedDelta", {"accrued": ACCRUAL, "accruedPosted": MONEY, "scale": INT}, {"delta": MONEY},
                    lambda accrued, posted, scale: half_up(accrued, scale) - posted),
    "termAccrual": ("vecTermAccrual",
                    {"principal": MONEY, "annualRate": RATE, "startDate": DAY, "maturityDate": DAY,
                     "nextBusinessDate": DAY}, {"accrued": ACCRUAL},
                    lambda principal, rate, start, maturity, following:
                    half_up(interest_quotient(principal, rate, (min(maturity, following) - start).days), 6)),
    "interestTax": ("vecInterestTax",
                    {"gross": MONEY, "ratePercent": RATE, "currency": TEXT, "taxableBase": MONEY,
                     "exemptUpTo": MONEY}, {"tax": MONEY}, interest_tax),
    "periodicRate": ("vecPeriodicRate", {"annualRate": RATE}, {"periodicRate": FACTOR}, periodic_rate),
    "annuityPayment": ("vecAnnuity", {"principal": MONEY, "annualRate": RATE, "termMonths": INT, "scale": INT},
                       {"payment": MONEY}, annuity),
    "schedule": ("vecSchedule", LOAN,
                 {"count": INT, "payment": MONEY, "totalPrincipal": MONEY, "totalInterest": MONEY,
                  "lastPrincipal": MONEY, "lastDueDate": DAY}, schedule_summary),
    "scheduleRefused": ("vecScheduleRefused", LOAN, {}, schedule_refused),
    "instalment": ("vecInstalment", {**LOAN, "number": INT}, {"dueDate": DAY, "principal": MONEY, "interest": MONEY},
                   lambda *terms: build_schedule(*terms[:-1])[1][terms[-1] - 1]),
    "penalty": ("vecPenalty",
                {"principalDue": MONEY, "interestDue": MONEY, "penaltyRate": RATE, "days": INT, "scale": INT},
                {"penalty": MONEY},
                lambda principal, interest, rate, days, scale:
                half_up(interest_quotient(principal + interest, rate, days), scale)),
    "payoffAccrual": ("vecPayoffAccrual",
                      {"scheduledPrincipal": MONEY, "annualRate": RATE, "accrualStart": DAY, "businessDate": DAY,
                       "scale": INT}, {"accrued": MONEY},
                      lambda principal, rate, start, today, scale:
                      half_up(interest_quotient(principal, rate, (today - start).days), scale)),
    "provisionFee": ("vecProvisionFee", {"principal": MONEY, "feeRate": RATE, "scale": INT}, {"fee": MONEY},
                     lambda principal, rate, scale: half_up(principal * rate / 100, scale)),
    "fxConvert": ("vecFxConvert", {"amount": MONEY, "fxRate": RATE, "scale": INT}, {"converted": MONEY},
                  lambda amount, rate, scale: half_up(amount * rate, scale)),
    "fxDealRate": ("vecFxDealRate", {"customerSellsForeign": FLAG, "buyRate": RATE, "sellRate": RATE},
                   {"fxRate": RATE}, lambda sells, buy, sell: buy if sells else sell),
    "fxRateUsable": ("vecFxRateUsable", {"rateDate": DAY, "businessDate": DAY, "maxAgeDays": INT}, {"usable": FLAG},
                     lambda rated, today, limit: 0 <= (today - rated).days <= limit),
    "daysBetween": ("vecDaysBetween", {"fromDate": DAY, "toDate": DAY}, {"days": INT},
                    lambda first, last: (last - first).days),
    "addMonths": ("vecAddMonths", {"baseDate": DAY, "months": INT}, {"date": DAY}, add_months),
    # holidayCount limits the rule to the first entries of the holiday list.
    "isBusinessDay": ("vecBusinessDay", {"date": DAY, "holidayCount": INT}, {"businessDay": FLAG},
                      lambda day, count: is_business_day(day, HOLIDAY_DATES[:count])),
    "nextBusinessDay": ("vecNextBusinessDay", {"date": DAY}, {"nextDate": DAY}, next_business_day),
    "isMonthEnd": ("vecMonthEnd", {"date": DAY}, {"monthEnd": FLAG},
                   lambda day: is_business_day(day) and next_business_day(day).month != day.month),
    "isYearEnd": ("vecYearEnd", {"date": DAY}, {"yearEnd": FLAG},
                  lambda day: is_business_day(day) and next_business_day(day).year != day.year),
}

SEED_LOAN = ("12000000.00", "12", 12, "2026-01-02", 0)
MONTH_END_LOAN = ("6000000.00", "12", 6, "2026-01-31", 0)
LEAP_LOAN = ("3000000.00", "12", 3, "2027-11-30", 0)

# One tuple per vector: identifier suffix, then the inputs in the order of RULES.
CASES = {
    "postingScale": [*((code.lower(), code) for code in SCALES), ("unknown", "JPY"), ("longer-than-a-code", "USDX")],
    "round": [
        ("idr-tie-up-from-zero", "0.5", 0), ("idr-tie-odd", "1.5", 0), ("idr-tie-even", "2.5", 0),
        ("idr-just-below-tie", "2.499999999999", 0), ("idr-no-double-rounding", "0.499999999999999999999999", 0),
        ("idr-above-tie", "1541.500001", 0), ("idr-zero", "0", 0), ("usd-tie-half-cent", "0.005", 2),
        ("usd-tie-binary-trap", "1.005", 2), ("usd-tie-binary-trap-2", "2.675", 2), ("usd-just-below-tie", "0.0049999", 2),
        ("usd-carry", "99.995", 2), ("largest-money", "99999999999999999.99", 2)],
    "roundRefused": [("scale-one", "1.25", 1), ("unknown-currency", "1.25", -1), ("scale-three", "1.25", 3)],
    "round6": [("tie", "0.0000005"), ("below-tie", "0.000000499999999999999999"), ("repeating", "0.342465753424657534246575"),
               ("carry", "9.9999995")],
    "round12": [("tie", "0.0000000000005"), ("below-tie", "0.000000000000499999999999"),
                ("repeating", "0.008333333333333333333333"), ("carry", "1.9999999999995")],
    "isAtScale": [("idr-whole", "250000.00", 0), ("idr-cents", "250000.01", 0), ("usd-cents", "10.25", 2),
                  ("usd-mills", "10.255", 2)],
    "tierRate": [("zero", "0.00"), ("below-second-floor", "9999999.99"), ("at-second-floor", "10000000.00"),
                 ("seed-account", "12500000.00"), ("below-third-floor", "99999999.99"), ("at-third-floor", "100000000.00"),
                 ("large", "850000000.00")],
    "simpleInterest": [
        ("seed-weekend", "12500000.00", "1.5", 3), ("seed-one-day", "12500000.00", "1.5", 1),
        ("low-tier", "7800000.00", "0.5", 3), ("low-tier-2", "5600000.00", "0.5", 3), ("giro", "29300000.00", "0.5", 3),
        ("top-tier", "850000000.00", "2.25", 3), ("usd", "1000.00", "0.25", 3), ("sgd", "500.00", "0.25", 3),
        ("eur", "300.00", "0.25", 1), ("tie-at-seventh-decimal", "36.50", "0.0005", 1),
        ("below-tie-at-seventh-decimal", "36.49", "0.0005", 1), ("one-cent", "0.01", "0.5", 1),
        ("zero-balance", "0.00", "1.5", 3), ("zero-rate", "5000000.00", "0", 3), ("zero-days", "5000000.00", "1.5", 0),
        ("full-year", "36500.00", "1", 365), ("leap-year-actual-365", "36500.00", "1", 366),
        ("wide-factors", "999999999999.99", "99.999999", 366)],
    "postedDelta": [
        ("first-day", "1541.095890", "0.00", 0), ("second-day", "2054.794520", "1541.00", 0),
        ("no-change", "2055.400000", "2055.00", 0), ("tie", "2055.500000", "2055.00", 0),
        ("below-tie", "2055.499999", "2055.00", 0), ("usd-first", "0.020548", "0.00", 2), ("usd-tie", "0.025000", "0.02", 2),
        ("usd-no-change", "0.024999", "0.02", 2), ("seed-deposit", "27602.739726", "24932.00", 0)],
    "termAccrual": [
        ("seed-to-maturity", "10000000.00", "3.25", "2026-01-02", "2026-02-02", "2026-02-02"),
        ("seed-before-maturity", "10000000.00", "3.25", "2026-01-02", "2026-02-02", "2026-01-30"),
        ("capped-at-maturity", "10000000.00", "3.25", "2026-01-02", "2026-02-02", "2026-02-09"),
        ("placement-day", "10000000.00", "3.25", "2026-01-30", "2026-02-28", "2026-01-30"),
        ("three-months", "50000000.00", "3.5", "2026-01-30", "2026-04-30", "2026-05-04"),
        ("twelve-months", "8000000.00", "4", "2026-01-30", "2027-01-30", "2027-02-01")],
    "interestTax": [
        ("idr-taxed", "27603.00", "20", "IDR", "10000000.00", "7500000.00"),
        ("idr-exempt-at-limit", "15000.00", "20", "IDR", "7500000.00", "7500000.00"),
        ("idr-taxed-above-limit", "15000.00", "20", "IDR", "7500001.00", "7500000.00"),
        ("idr-rounds-down", "7.00", "20", "IDR", "10000000.00", "7500000.00"),
        ("idr-rounds-up", "8.00", "20", "IDR", "10000000.00", "7500000.00"),
        ("idr-tie", "5.00", "10", "IDR", "10000000.00", "7500000.00"),
        ("usd-never-exempt", "0.63", "20", "USD", "1000.00", "7500000.00"),
        ("usd-below-cent", "0.02", "20", "USD", "1000.00", "7500000.00"),
        ("usd-tie", "0.05", "10", "USD", "1000.00", "7500000.00"),
        ("zero-gross", "0.00", "20", "IDR", "10000000.00", "7500000.00")],
    "periodicRate": [("twelve", "12"), ("ten", "10"), ("eleven-and-a-quarter", "11.25"), ("smallest", "0.000001"),
                     ("largest", "999.999999"), ("zero", "0"), ("rounds-up", "0.000002")],
    "annuityPayment": [
        ("seed-loan", "12000000.00", "12", 12, 0), ("minimum-loan", "1000000.00", "12", 3, 0),
        ("maximum-loan", "500000000.00", "12", 60, 0), ("ten-percent", "25000000.00", "10", 24, 0),
        ("fractional-rate", "75000000.00", "11.25", 36, 0), ("zero-rate", "1000000.00", "0", 3, 0),
        ("zero-rate-tie", "1000001.00", "0", 2, 0), ("one-month", "1000000.00", "12", 1, 0),
        ("longest-term", "500000000.00", "9.5", 360, 0), ("smallest-rate", "1000000.00", "0.000001", 12, 0),
        ("zero-term", "1000000.00", "12", 0, 0),
        ("cents", "10000.00", "7.5", 48, 2),
        # Truncated or unrounded factors give 229693415.
        ("factor-rounds-each-month", "2637000000.00", "8.25", 12, 0)],
    "schedule": [
        ("seed-loan", *SEED_LOAN), ("minimum-loan", "1000000.00", "12", 3, "2026-01-30", 0),
        ("maximum-loan", "500000000.00", "12", 60, "2026-01-30", 0), ("fractional-rate", "75000000.00", "11.25", 36, "2026-01-30", 0),
        ("zero-rate", "1000000.00", "0", 3, "2026-01-30", 0), ("one-month", "1000000.00", "12", 1, "2026-01-31", 0),
        ("longest-term", "500000000.00", "9.5", 360, "2026-01-31", 0), ("cents", "10000.00", "7.5", 48, "2026-01-30", 2)],
    "scheduleRefused": [
        ("zero-term", "1000000.00", "12", 0, "2026-01-30", 0), ("term-above-array", "1000000.00", "12", 361, "2026-01-30", 0),
        ("zero-principal", "0.00", "12", 12, "2026-01-30", 0), ("repaid-too-early", "10.00", "0", 12, "2026-01-30", 0),
        ("nothing-repaid", "5.00", "0", 12, "2026-01-30", 0)],
    "instalment": [
        *((f"seed-loan-{number}", *SEED_LOAN, number) for number in (1, 2, 6, 11, 12)),
        ("month-end-february", *MONTH_END_LOAN, 1), ("month-end-march-returns-to-31", *MONTH_END_LOAN, 2),
        ("month-end-april", *MONTH_END_LOAN, 3), ("leap-february", *LEAP_LOAN, 3)],
    "penalty": [
        ("seed-loan-three-days", "946185.00", "120000.00", "5", 3, 0), ("seed-loan-same-day", "946185.00", "120000.00", "5", 0, 0),
        ("tie", "3533650.00", "120000.00", "5", 1, 0), ("tie-to-one", "3000.00", "650.00", "5", 1, 0),
        ("below-tie", "3000.00", "649.00", "5", 1, 0),
        ("no-double-rounding", "3649.99", "0.00", "5.000013", 1, 0), ("long-overdue", "946185.00", "120000.00", "5", 97, 0)],
    "payoffAccrual": [
        ("seed-loan-from-start", "12000000.00", "12", "2026-01-02", "2026-01-30", 0),
        ("after-first-instalment", "11053815.00", "12", "2026-02-02", "2026-02-09", 0),
        ("same-day", "11053815.00", "12", "2026-02-02", "2026-02-02", 0),
        ("before-start", "12000000.00", "12", "2026-02-02", "2026-01-30", 0),
        ("tie", "9125.00", "1", "2026-01-30", "2026-02-01", 0), ("nothing-scheduled", "0.00", "12", "2026-02-02", "2026-02-09", 0)],
    "provisionFee": [("seed-loan", "12000000.00", "1", 0), ("tie", "1000050.00", "1", 0), ("below-tie", "1000049.00", "1", 0),
                     ("fractional-rate", "75000000.00", "0.125", 0)],
    "fxConvert": [
        ("sell-usd", "500.00", "16650", 0), ("buy-usd", "1234.56", "16850", 0), ("one-cent-tie", "0.01", "16650", 0),
        ("eur-tie", "99.99", "19450", 0), ("six-decimals", "1000.01", "16650.123456", 0),
        ("sgd-rounds-down", "0.07", "13150.5", 0), ("largest-command", "999999999.99", "19800.999999", 0),
        ("foreign-target", "1000000.00", "0.00006", 2)],
    "fxDealRate": [("customer-sells", True, "16650", "16850"), ("customer-buys", False, "16650", "16850")],
    "fxRateUsable": [
        ("same-day", "2026-01-30", "2026-01-30", 3), ("at-limit", "2026-01-30", "2026-02-02", 3),
        ("too-old", "2026-01-30", "2026-02-03", 3), ("future", "2026-02-02", "2026-01-30", 3)],
    "daysBetween": [
        ("weekend", "2026-01-30", "2026-02-02"), ("same-day", "2026-01-30", "2026-01-30"), ("year", "2026-01-01", "2027-01-01"),
        ("leap-february", "2028-02-28", "2028-03-01"), ("common-february", "2026-02-28", "2026-03-01"),
        ("reverse", "2026-02-02", "2026-01-30"), ("dormancy", "2020-11-30", "2026-01-30")],
    "addMonths": [
        ("plain", "2026-01-02", 1), ("clamp-february", "2026-01-31", 1), ("clamp-leap-february", "2028-01-31", 1),
        ("clamp-april", "2026-01-31", 3), ("no-clamp-march", "2026-01-31", 2), ("from-february", "2026-02-28", 1),
        ("across-year", "2026-01-30", 12), ("leap-day-one-year", "2028-02-29", 12), ("zero", "2026-01-31", 0)],
    "isBusinessDay": [
        ("friday", "2026-01-30", 16), ("saturday", "2026-01-31", 16), ("sunday", "2026-02-01", 16),
        ("monday", "2026-02-02", 16), ("holiday", "2026-02-17", 16), ("last-listed-holiday", "2027-01-01", 16),
        ("holiday-beyond-count", "2026-02-17", 3), ("single-holiday", "2026-01-01", 1),
        ("no-holidays-weekday", "2026-01-01", 0), ("no-holidays-saturday", "2026-01-31", 0),
        ("before-known-saturday", "1999-12-31", 16), ("sunday-in-1999", "1999-12-26", 16)],
    "nextBusinessDay": [
        ("weekday", "2026-01-29"), ("weekend", "2026-01-30"), ("holiday-after-weekend", "2026-02-13"),
        ("holiday-week", "2026-03-17"), ("from-saturday", "2026-01-31"), ("year-change", "2026-12-31")],
    "isMonthEnd": [("january", "2026-01-30"), ("day-before", "2026-01-29"), ("saturday-31st", "2026-01-31"),
                   ("holiday-monday-after", "2026-05-29"), ("december", "2026-12-31")],
    "isYearEnd": [("december", "2026-12-31"), ("day-before", "2026-12-30"), ("january", "2026-01-30"),
                  ("saturday-31st", "2022-12-31")],
}


def parse(kind, value):
    if kind[0] == "decimal":
        return D(value)
    return date.fromisoformat(value) if kind[0] == "date" else value


def as_json(kind, value):
    if kind[0] == "decimal":
        return format(value if kind[1] is None else value.quantize(D(1).scaleb(-kind[1])), "f")
    return value.isoformat() if kind[0] == "date" else value


def as_rpg(kind, value):
    if kind[0] == "flag":
        return "*on" if value else "*off"
    if kind[0] == "date":
        return f"d'{value}'"
    return f"'{value}'" if kind[0] == "text" else str(value)


def build():
    vectors = []
    for rule, cases in CASES.items():
        _, inputs, outputs, function = RULES[rule]
        for suffix, *raw in cases:
            assert len(raw) == len(inputs), (rule, suffix)
            values = [parse(kind, value) for kind, value in zip(inputs.values(), raw)]
            result = function(*values)
            result = result if isinstance(result, tuple) else (result,)
            assert len(result) == len(outputs), (rule, suffix)
            vectors.append({
                "id": f"{rule}/{suffix}", "rule": rule,
                "input": {name: as_json(kind, value) for (name, kind), value in zip(inputs.items(), values)},
                "expected": {name: as_json(kind, value) for (name, kind), value in zip(outputs.items(), result)}
                if outputs else {"refused": True}})
    assert len({vector["id"] for vector in vectors}) == len(vectors)
    return vectors


def render_json(vectors):
    head = {"name": "rules", "synthetic": True, "specification": "contracts/SPEC.md", "holidays": HOLIDAYS,
            "rateTiers": [{"minBalance": floor, "rate": rate} for floor, rate in TIERS]}
    text = json.dumps(head, indent=1)[:-2] + ',\n "vectors": [\n'
    return text + ",\n".join("  " + json.dumps(vector) for vector in vectors) + "\n ]\n}\n"


def wrap(statement, width=100):
    lines = []
    while len(statement) > width:
        cut = statement.rindex(": ", 0, width)
        lines.append(statement[:cut])
        statement = "            " + statement[cut:]
    return [*lines, statement]


def render_rpg(vectors):
    lines = ["**free", "// GENERATED FILE. Do not edit: run python3 tools/rules/build_vectors.py", "",
             f"plan({len(vectors)});", ""]
    lines += [f"addHoliday(d'{day}');" for day in HOLIDAYS]
    lines += [""] + [f"addTier({floor}: {rate});" for floor, rate in TIERS]
    previous = None
    for vector in vectors:
        procedure, inputs, outputs, _ = RULES[vector["rule"]]
        if vector["rule"] != previous:
            lines.append("")
            previous = vector["rule"]
        parts = [f"'{vector['id']}'"]
        parts += [as_rpg(kind, vector["input"][name]) for name, kind in inputs.items()]
        parts += [as_rpg(kind, vector["expected"][name]) for name, kind in outputs.items()]
        lines += wrap(f"{procedure}({': '.join(parts)});")
    return "\n".join(lines) + "\n"


def main():
    with localcontext() as context:
        context.prec = PRECISION
        vectors = build()
    outputs = {JSON_OUT: render_json(vectors), RPG_OUT: render_rpg(vectors)}
    if "--check" in sys.argv[1:]:
        stale = [str(path.relative_to(ROOT)) for path, text in outputs.items()
                 if not path.exists() or path.read_text(encoding="utf-8") != text]
        if stale:
            sys.exit("stale generated files: " + ", ".join(stale))
        print(f"{len(vectors)} vectors are up to date")
        return
    for path, text in outputs.items():
        path.write_text(text, encoding="utf-8")
        print(f"wrote {path.relative_to(ROOT)}")
    print(f"{len(vectors)} vectors")


if __name__ == "__main__":
    main()
