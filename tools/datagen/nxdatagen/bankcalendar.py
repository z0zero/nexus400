"""Business dates. The contract calendar starts in 2026, so the last quarter of 2025 needs its holidays here."""
from bisect import bisect_right
from calendar import monthrange
from datetime import date, timedelta

# Joint ministerial decree on public holidays and collective leave 2025, last quarter only.
HOLIDAYS_BEFORE_CONTRACT = {date(2025, 12, 25): "Christmas Day", date(2025, 12, 26): "Collective leave"}
KNOWN_FROM = date(2025, 10, 1)


def plus_months(day, count):
    """Adds calendar months and clamps to the month end."""
    index = day.month - 1 + count
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))


def weekday_on_or_before(day):
    return day - timedelta(days=max(0, day.weekday() - 4))


class BusinessCalendar:
    def __init__(self, contract_calendar):
        self.holidays = {date.fromisoformat(row["date"]) for row in contract_calendar["holidays"]} | set(HOLIDAYS_BEFORE_CONTRACT)

    def is_business_day(self, day):
        return day.weekday() < 5 and day not in self.holidays

    def _step(self, day, days):
        day += timedelta(days=days)
        while not self.is_business_day(day):
            day += timedelta(days=days)
        return day

    def next(self, day):
        return self._step(day, 1)

    def previous(self, day):
        return self._step(day, -1)


class History:
    """The business dates of the generated bank: three full months and the running month up to the business date of the core seed."""

    MONTHS_BEFORE = 3

    def __init__(self, calendar, business_date):
        month = plus_months(business_date.replace(day=1), -self.MONTHS_BEFORE)
        if month < KNOWN_FROM:
            raise ValueError(f"No holidays are known before {KNOWN_FROM}. Extend HOLIDAYS_BEFORE_CONTRACT first.")
        first = month if calendar.is_business_day(month) else calendar.next(month)
        self.opening = calendar.previous(first)
        self.days = [first]
        while self.days[-1] < business_date:
            self.days.append(calendar.next(self.days[-1]))
        self.following = calendar.next(business_date)
        self.ordinals = [day.toordinal() for day in self.days]

    def next_after(self, index):
        return self.days[index + 1] if index + 1 < len(self.days) else self.following

    def is_month_end(self, index):
        return self.next_after(index).month != self.days[index].month

    def is_year_end(self, index):
        return self.next_after(index).year != self.days[index].year

    def index_on_or_after(self, ordinal):
        """Index of the first business date on or after a calendar day. Equals len(days) when that lies beyond the history."""
        return bisect_right(self.ordinals, ordinal - 1)

    def paydays(self):
        """The 25th of each month, or the last business date before it."""
        return [max(i for i, day in enumerate(self.days) if (day.year, day.month) == month and day.day <= 25)
                for month in dict.fromkeys((day.year, day.month) for day in self.days)]
