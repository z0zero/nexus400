"""Exact integer arithmetic for SPEC sections 1, 6 and 7.

Money is held in hundredths of the currency unit, also for the rupiah, whose amounts are then multiples of 100. Accruals and FX rates
are held in millionths, annual rates in millionths of a percent.
"""

HUNDREDTHS = 100
MILLION = 10 ** 6
TRILLION = 10 ** 12


def half_up(numerator, denominator):
    """The quotient of two non-negative integers, rounded half up."""
    return (2 * numerator + denominator) // (2 * denominator)


def cents(text):
    """Hundredths of a plain decimal such as 250000.00."""
    whole, _, fraction = text.partition(".")
    return int(whole) * HUNDREDTHS + int((fraction + "00")[:2])


def millionths(text):
    whole, _, fraction = text.partition(".")
    return int(whole) * MILLION + int((fraction + "000000")[:6])


def money(value):
    return f"{value // 100}.{value % 100:02d}"


def signed_money(value):
    return money(value) if value >= 0 else "-" + money(-value)


def six_places(value):
    return f"{value // MILLION}.{value % MILLION:06d}"


def round_to_unit(numerator, denominator, unit):
    """A quotient in hundredths, rounded half up to a multiple of the posting unit (100 for IDR, 1 for the others)."""
    return half_up(numerator, denominator * unit) * unit


def simple_interest(balance, rate, days):
    """round6(balance * rate * days / 36500) in millionths."""
    return half_up(balance * rate * days, 3_650_000)


def posted(accrued, unit):
    """round(accrued) in hundredths."""
    return half_up(accrued, 10_000 * unit) * unit


def percentage(amount, rate, unit):
    """round(amount * rate / 100) with the rate in millionths of a percent."""
    return round_to_unit(amount * rate, 100 * MILLION, unit)


def penalty(amount, rate, days, unit=HUNDREDTHS):
    """round(amount * rate * days / 36500)."""
    return round_to_unit(amount * rate * days, 36500 * MILLION, unit)


class Annuity:
    """Instalment plans of one annual rate. Factors are cached per term."""

    def __init__(self, rate):
        self.monthly = half_up(rate * TRILLION, 1200 * MILLION)
        self.factors = {}

    def _factor(self, months):
        if months not in self.factors:
            factor = TRILLION
            for _ in range(months):
                factor = half_up(factor * (TRILLION + self.monthly), TRILLION)
            self.factors[months] = factor
        return self.factors[months]

    def plan(self, principal, months, unit=HUNDREDTHS):
        """Returns the payment and one (principal, interest) pair per instalment, in hundredths."""
        if self.monthly == 0:
            payment = round_to_unit(principal, months, unit)
        else:
            factor = self._factor(months)
            # round6 of principal in units: hundredths / 100, rate and factor with 12 decimals each
            numerator = half_up(principal * self.monthly * factor, 100 * TRILLION * MILLION)
            payment = half_up(numerator * MILLION * HUNDREDTHS, (factor - TRILLION) * unit) * unit
        outstanding, rows = principal, []
        for number in range(1, months + 1):
            interest = round_to_unit(outstanding * self.monthly, TRILLION, unit)
            part = outstanding if number == months else payment - interest
            rows.append((part, interest))
            outstanding -= part
        return payment, rows
