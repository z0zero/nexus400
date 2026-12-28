"""Decimal arithmetic and calendar helpers (SPEC sections 1, 6, 7 and 8)."""
import calendar
import json
import re
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal, getcontext

from . import CONTRACTS

getcontext().prec = 80
D = Decimal
ZERO = D(0)
PLAIN_DECIMAL = re.compile(r"[0-9]+(\.[0-9]+)?")


def catalog(name):
    return json.loads((CONTRACTS / "catalog" / f"{name}.json").read_text(encoding="utf-8"))


_currencies = catalog("currencies")
SCALE = {c["code"]: c["postingScale"] for c in _currencies["currencies"]}
MAX_AMOUNT = D(_currencies["maxCommandAmount"])


def half_up(value, places):
    return D(value).quantize(D(1).scaleb(-places), rounding=ROUND_HALF_UP)


def to_posting(value, currency="IDR"):
    """round(x) of the contract: HALF_UP to the posting scale of the currency."""
    return half_up(value, SCALE[currency])


def text(value, places=2):
    """Wire form with a fixed number of decimals. The value must already fit."""
    result = half_up(value, places)
    assert result == value, (value, places)
    return str(abs(result) if result == 0 else result)


def simple_interest(balance, rate, days):
    return D(balance) * D(rate) * days / D(36500)


def instalment_plan(principal, rate, months, start):
    """Annuity schedule as (payment, [(number, due date, principal, interest)])."""
    monthly = half_up(D(rate) / D(1200), 12)
    factor = D(1)
    for _ in range(months):
        factor = half_up(factor * (1 + monthly), 12)
    if monthly == 0:
        payment = to_posting(D(principal) / months)
    else:
        payment = to_posting(half_up(principal * monthly * factor, 6) / (factor - 1))
    outstanding, rows = D(principal), []
    for number in range(1, months + 1):
        interest = to_posting(outstanding * monthly)
        part = outstanding if number == months else payment - interest
        rows.append((number, plus_months(start, number), part, interest))
        outstanding -= part
    return payment, rows


def plus_months(day, count):
    """Add calendar months and clamp to the month end."""
    index = day.month - 1 + count
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


class BusinessCalendar:
    def __init__(self, source=None):
        source = source or catalog("calendar")
        self.holidays = {date.fromisoformat(h["date"]) for h in source["holidays"]}

    def is_business_day(self, day):
        return day.weekday() < 5 and day not in self.holidays

    def step(self, day, direction):
        day += timedelta(days=direction)
        while not self.is_business_day(day):
            day += timedelta(days=direction)
        return day

    def next(self, day):
        return self.step(day, 1)

    def previous(self, day):
        return self.step(day, -1)

    def is_month_end(self, day):
        return self.next(day).month != day.month

    def is_year_end(self, day):
        return self.next(day).year != day.year
