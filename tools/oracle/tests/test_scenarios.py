"""Relations between scenario outcomes and proof that the runner reports a wrong expectation."""
import copy
import unittest

from nxoracle import CONTRACTS, schema
from nxoracle.scenario import SCENARIOS, Run, load

STATE = ("journals", "accounts", "gl", "termDeposits", "loans", "openItems", "day")


def scenario(number):
    return load(next(SCENARIOS.glob(f"SC-{number:03d}-*.json")))


def state(number):
    return {name: Run(scenario(number)).document[name] for name in STATE}


class Relations(unittest.TestCase):
    def test_terminal_channel_equals_teller_channel(self):
        self.assertEqual(state(1), state(2))

    def test_restarted_day_equals_uninterrupted_day(self):
        self.assertEqual(state(13), state(14))

    def test_restarted_period_is_a_prefix_of_the_month_end(self):
        restarted, complete = state(27), state(12)
        self.assertEqual(restarted["journals"], complete["journals"][:len(restarted["journals"])])


class Runner(unittest.TestCase):
    def test_wrong_expectations_are_reported(self):
        wrong = copy.deepcopy(scenario(1))
        wrong["steps"][0]["expect"]["status"] = "REJECTED"
        wrong["anchors"]["ledger"]["001400000001"] = "12000001.00"
        wrong["anchors"]["gl"]["001/2010/IDR"] = "0.00"
        wrong["anchors"]["journalCount"] = 4
        self.assertEqual(len(Run(wrong).problems), 4)

    def test_wrong_counts_are_reported(self):
        wrong = copy.deepcopy(scenario(5))
        wrong["steps"][0]["expect"]["counts"] = {"POSTED": 50}
        self.assertEqual(len(Run(wrong).problems), 1)

    def test_schema_validator_reports_defects(self):
        rules = load(CONTRACTS / "schema" / "scenario.schema.json")
        self.assertEqual(schema.violations(scenario(1), rules), [])
        broken = copy.deepcopy(scenario(1))
        broken["extra"], broken["id"], broken["steps"][0]["channel"] = True, "SC-1", "BATCH"
        del broken["steps"][1]["expect"]
        self.assertEqual(len(schema.violations(broken, rules)), 4)


if __name__ == "__main__":
    unittest.main()
