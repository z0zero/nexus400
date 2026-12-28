"""Arithmetic checked against values worked out by hand, not taken from the oracle."""
import unittest
from datetime import date
from decimal import Decimal as D

from nxoracle.money import BusinessCalendar, half_up, instalment_plan, plus_months, simple_interest, text, to_posting


class Rounding(unittest.TestCase):
    def test_half_away_from_zero(self):
        self.assertEqual(to_posting(D("1953752.5")), D("1953753"))
        self.assertEqual(to_posting(D("2.5")), D("3"))
        self.assertEqual(to_posting(D("-2.5")), D("-3"))
        self.assertEqual(to_posting(D("0.005"), "USD"), D("0.01"))
        self.assertEqual(to_posting(D("0.0049999999"), "USD"), D("0.00"))
        self.assertEqual(half_up(D("0.0000005"), 6), D("0.000001"))

    def test_text_refuses_silent_rounding(self):
        self.assertEqual(text(D("5")), "5.00")
        with self.assertRaises(AssertionError):
            text(D("5.001"))


class Interest(unittest.TestCase):
    def test_savings_accrual(self):
        # 12500000 * 1.5 * 3 = 56250000; 36500 * 1541 = 56246500; remainder 3500 / 36500 = 0.095890
        self.assertEqual(half_up(simple_interest(12500000, "1.5", 3), 6), D("1541.095890"))
        # 850000000 * 0.5 * 3 = 1275000000; 36500 * 34931 = 1274981500; remainder 18500 / 36500 = 0.506849
        self.assertEqual(half_up(simple_interest(850000000, "0.5", 3), 6), D("34931.506849"))

    def test_term_deposit_maturity(self):
        # 10000000 * 3.25 * 31 = 1007500000; 36500 * 27602 = 1007473000; remainder 27000 / 36500 = 0.739726
        interest = half_up(simple_interest(10000000, "3.25", 31), 6)
        self.assertEqual(interest, D("27602.739726"))
        self.assertEqual(to_posting(interest), D("27603"))
        # 20 percent of 27603 = 5520.6
        self.assertEqual(to_posting(D(27603) * 20 / 100), D("5521"))


class Annuity(unittest.TestCase):
    def test_three_months_at_twelve_percent(self):
        # i = 0.01, f = 1.030301. 6000000 * 0.01 * 1.030301 / 0.030301 = 61818.06 / 0.030301 = 2040132.67
        payment, rows = instalment_plan(D(6000000), "12", 3, date(2026, 1, 30))
        self.assertEqual(payment, D("2040133"))
        # 60000 on 6000000, then 40198.67 on 4019867, then 20199.33 on the remaining 2019933
        self.assertEqual([(int(p), int(i)) for _, _, p, i in rows], [(1980133, 60000), (1999934, 40199), (2019933, 20199)])
        self.assertEqual([str(due) for _, due, _, _ in rows], ["2026-02-28", "2026-03-30", "2026-04-30"])

    def test_zero_rate(self):
        payment, rows = instalment_plan(D(1000000), "0", 3, date(2026, 1, 2))
        self.assertEqual(payment, D("333333"))
        self.assertEqual([int(p) for _, _, p, _ in rows], [333333, 333333, 333334])

    def test_principal_is_always_repaid(self):
        for principal in range(1000000, 500000000, 49876543):
            for months in (3, 7, 12, 36, 60):
                _, rows = instalment_plan(D(principal), "12", months, date(2026, 1, 31))
                self.assertEqual(sum(p for _, _, p, _ in rows), principal)
                self.assertTrue(all(p > 0 and i >= 0 for _, _, p, i in rows))


class Dates(unittest.TestCase):
    def test_month_end_clamp(self):
        self.assertEqual(plus_months(date(2026, 1, 31), 1), date(2026, 2, 28))
        self.assertEqual(plus_months(date(2027, 11, 30), 3), date(2028, 2, 29))
        self.assertEqual(plus_months(date(2026, 12, 2), 1), date(2027, 1, 2))

    def test_calendar(self):
        days = BusinessCalendar()
        self.assertEqual(days.next(date(2026, 1, 30)), date(2026, 2, 2))
        self.assertEqual(days.next(date(2026, 2, 13)), date(2026, 2, 18))
        self.assertEqual(days.next(date(2026, 12, 31)), date(2027, 1, 4))
        self.assertEqual(days.previous(date(2026, 2, 18)), date(2026, 2, 13))
        self.assertTrue(days.is_month_end(date(2026, 1, 30)))
        self.assertFalse(days.is_year_end(date(2026, 1, 30)))
        self.assertTrue(days.is_year_end(date(2026, 12, 31)))


if __name__ == "__main__":
    unittest.main()
