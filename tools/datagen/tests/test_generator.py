"""Determinism, sizes and refusals of the generator."""
import json
import os
import shutil
import subprocess
import unittest
from collections import Counter
from decimal import Decimal

from .support import CONTRACTS, TOOL, WORK, data_set, generate, manifest, rows, run

INTERPRETERS = [path for path in map(shutil.which, ("python3.11", "python3.12", "python3.13", "python3.14")) if path]


class Determinism(unittest.TestCase):
    def test_every_python_version_and_environment_gives_the_same_bytes(self):
        wanted = (data_set("demo") / "manifest.json").read_bytes()
        environments = ({"PYTHONHASHSEED": "1", "TZ": "Asia/Jakarta", "LC_ALL": "C"},
                        {"PYTHONHASHSEED": "2", "TZ": "America/New_York", "LC_ALL": "C.UTF-8", "PYTHONUTF8": "1"})
        self.assertTrue(INTERPRETERS)
        for number, interpreter in enumerate(INTERPRETERS):
            for index, environment in enumerate(environments):
                folder = WORK / f"determinism-{number}-{index}"
                with self.subTest(interpreter=interpreter, environment=environment):
                    subprocess.run([interpreter, "-B", TOOL / "generate.py", "demo", "--out", folder, "--quiet"], check=True,
                                   capture_output=True, env={"PATH": os.environ["PATH"], **environment})
                    self.assertEqual((folder / "manifest.json").read_bytes(), wanted)
                    for name in ("journal.csv", "account.csv"):
                        self.assertEqual((folder / name).read_bytes(), (data_set("demo") / name).read_bytes())

    def test_another_seed_value_gives_other_data_with_the_same_sizes(self):
        first, second = (manifest(data_set("demo", *options)) for options in ((), ("--seed=7",)))
        for name in ("customers", "accounts", "financialTransactions"):
            self.assertEqual(first["counts"][name], second["counts"][name])
        digests = [{file["name"]: file["sha256"] for file in document["files"]} for document in (first, second)]
        self.assertNotEqual(digests[0]["journal.csv"], digests[1]["journal.csv"])
        self.assertEqual(digests[0]["gl_account.csv"], digests[1]["gl_account.csv"])


class Sizes(unittest.TestCase):
    def assert_sizes(self, folder, customers, accounts, transactions):
        codes = json.loads((CONTRACTS / "catalog/txn-codes.json").read_text(encoding="utf-8"))["txnCodes"]
        initiated = {code["code"] for code in codes if code["customerInitiated"]}
        by_code = Counter(row["txn_code"] for row in rows(folder, "journal"))
        self.assertEqual((len(rows(folder, "customer")), len(rows(folder, "account")), sum(by_code[code] for code in initiated)),
                         (customers, accounts, transactions))
        return by_code, initiated

    def test_the_profiles_have_exactly_the_promised_sizes(self):
        for profile, sizes in (("demo", (100, 150, 1_000)), ("small", (1_000, 1_500, 10_000))):
            with self.subTest(profile=profile):
                by_code, initiated = self.assert_sizes(data_set(profile), *sizes)
                self.assertEqual({code for code in initiated if not by_code[code]}, set(), "every customer transaction occurs")

    def test_stress_takes_any_sizes_and_warns(self):
        sizes = ("--customers=777", "--accounts=1111", "--transactions=8888")
        code, text = run(generate.main, "stress", *sizes, "--out", WORK / "refused")
        self.assertEqual(code, 2)
        self.assertIn("--yes", text)
        self.assertFalse((WORK / "refused").exists())
        self.assert_sizes(data_set("stress", *sizes, "--yes"), 777, 1111, 8888)

    def test_large_needs_a_confirmation(self):
        code, text = run(generate.main, "large", "--out", WORK / "refused")
        self.assertEqual(code, 2)
        self.assertIn("GB", text)


class Content(unittest.TestCase):
    def test_the_core_seed_is_included_with_its_balances(self):
        seed = json.loads((CONTRACTS / "fixtures/seed-core.json").read_text(encoding="utf-8"))
        for profile in ("demo", "small"):
            accounts = {row["account_no"]: row for row in rows(data_set(profile), "account")}
            for wanted in seed["accounts"]:
                found = accounts[wanted["accountNo"]]
                self.assertEqual((Decimal(found["ledger_balance"]), found["status"]), (Decimal(wanted["ledgerBalance"]), wanted["status"]))

    def test_contact_data_cannot_belong_to_anybody(self):
        for row in rows(data_set("small"), "customer"):
            self.assertTrue(row["email"].endswith("@example.invalid"))
            self.assertTrue(row["phone"].startswith("SYN-"))

    def test_the_load_is_skewed(self):
        """A few accounts carry much of the traffic, and the last days of a month are busier than the middle."""
        folder = data_set("small")
        lines = Counter(row["account_no"] for row in rows(folder, "journal_line") if row["account_no"])
        busiest = sum(count for _, count in lines.most_common(len(lines) // 10))
        self.assertGreater(busiest, sum(lines.values()) * 0.25)
        payrolls = Counter(row["business_date"][8:] for row in rows(folder, "journal") if row["txn_code"] == "PAY")
        self.assertGreater(sum(count for day, count in payrolls.items() if day >= "24"), sum(payrolls.values()) / 2)

    def test_a_folder_with_other_files_is_left_alone(self):
        folder = WORK / "foreign"
        folder.mkdir()
        (folder / "letter.txt").write_text("keep me", encoding="utf-8")
        for options in ((), ("--replace",)):
            code, _ = run(generate.main, "demo", "--out", folder, *options)
            self.assertEqual(code, 2)
        self.assertEqual([entry.name for entry in folder.iterdir()], ["letter.txt"])

    def test_open_tills_stay_open_on_request(self):
        self.assertFalse([row for row in rows(data_set("demo"), "till") if row["status"] == "OPEN"])
        self.assertTrue([row for row in rows(data_set("demo", "--open-tills"), "till") if row["status"] == "OPEN"])
