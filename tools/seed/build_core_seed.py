#!/usr/bin/env python3
"""Build contracts/fixtures/seed-core.json, the small deterministic data set used by scenarios and the demo.

Usage: python3 tools/seed/build_core_seed.py [--check]
"""
import calendar
import json
import pathlib
import sys
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, getcontext

getcontext().prec = 80
ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / "contracts" / "fixtures" / "seed-core.json"
D = Decimal
BUSINESS_DATE, PRIOR_DATE, NEXT_DATE = date(2026, 1, 30), date(2026, 1, 29), date(2026, 2, 2)


def m(value):
    return str(D(value).quantize(D("0.01")))


def rnd(value, places=0):
    return D(value).quantize(D(1).scaleb(-places), rounding=ROUND_HALF_UP)


def plus_months(day, count):
    index = day.month - 1 + count
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def user(code, name, role, branch):
    return {"userId": code, "name": name, "role": role, "branch": branch}


users = [
    user("CSR01", "Nadia Prameswari", "CUSTOMER_SERVICE", "001"), user("TELLER01", "Arif Setiadi", "TELLER", "001"),
    user("TELLER02", "Lia Maharani", "TELLER", "001"), user("HEADTLR01", "Yusuf Hamdani", "HEAD_TELLER", "001"),
    user("HEADTLR02", "Rini Astuti", "HEAD_TELLER", "001"), user("BRMGR01", "Hendra Wijaya", "BRANCH_MANAGER", "001"),
    user("LOANOFC01", "Putri Ayuningtyas", "LOAN_OFFICER", "001"), user("BACKOFC01", "Fajar Nugroho", "BACK_OFFICE", "000"),
    user("BACKOFC02", "Citra Handayani", "BACK_OFFICE", "000"), user("FINANCE01", "Bayu Kurniawan", "FINANCE", "000"),
    user("FINANCE02", "Intan Permata", "FINANCE", "000"), user("AUDITOR01", "Dimas Prakoso", "AUDITOR", "000"),
    user("OPER01", "Wahyu Saputra", "OPERATOR", "000"), user("ADMIN01", "Sekar Arum", "ADMIN", "000"),
    user("ADMIN02", "Reza Fadillah", "ADMIN", "000"), user("TELLER21", "Kevin Halim", "TELLER", "002"),
    user("HEADTLR21", "Maria Simbolon", "HEAD_TELLER", "002"), user("BRMGR21", "Agus Santoso", "BRANCH_MANAGER", "002"),
    user("CSR21", "Fitri Andini", "CUSTOMER_SERVICE", "002"), user("CSR31", "Rizki Maulana", "CUSTOMER_SERVICE", "003"), user("TELLER31", "Dewi Kusuma", "TELLER", "003"),
    user("HEADTLR31", "Eko Purnomo", "HEAD_TELLER", "003"), user("BRMGR31", "Siti Rahmah", "BRANCH_MANAGER", "003"),
    user("LOANOFC21", "Yudi Hartono", "LOAN_OFFICER", "002"), user("LOANOFC31", "Melati Sari", "LOAN_OFFICER", "003"),
    user("SVCCHNL", "Synthetic channel adapter", "CHANNEL", "000"),
]


def cif(no, name, kind="INDIVIDUAL", risk="LOW", status="ACTIVE", opened="2024-03-01"):
    return {"cifNo": no, "branch": no[:3], "name": name, "type": kind, "riskRating": risk, "status": status,
            "email": f"cif{no}@example.invalid", "phone": f"SYN-{no}", "openedOn": opened}


customers = [
    cif("0010000001", "Dina Laras"), cif("0010000002", "Raka Putra"), cif("0010000003", "Anisa Dewi"),
    cif("0010000004", "Tirta Niaga", "CORPORATE"), cif("0010000005", "Sari Wulan"), cif("0010000006", "Galih Pratama", opened="2019-03-01"),
    cif("0010000007", "Maya Lestari", risk="MEDIUM"), cif("0020000001", "Bima Santoso"),
    cif("0020000002", "Laras Anindita"), cif("0020000003", "Hasan Basri", status="INACTIVE"), cif("0030000001", "Bahari Logistik", "CORPORATE", "HIGH"),
    cif("0030000002", "Joko Susilo"),
]
CONTROL = {"SAV-REG": "2010", "GIR-REG": "2020", "SAV-FCY": "2010", "TD-01M": "2030", "LN-ANN": "1200"}
opening = {}
accounts = []


def acct(no, owner, product, currency, start, final=None, status="ACTIVE", restriction="NONE", last="2026-01-29", opened="2024-03-01"):
    opening[no] = D(start)
    accounts.append({"accountNo": no, "cifNo": owner, "branch": no[:3], "productCode": product, "currency": currency,
                     "status": status, "restriction": restriction, "ledgerBalance": m(final or start),
                     "accruedInterest": "0.000000", "accruedPosted": "0.00", "openedOn": opened,
                     "lastCustomerTxnOn": last})


acct("001400000001", "0010000001", "SAV-REG", "IDR", 13150000, 12500000, last="2026-01-30")
acct("001400000002", "0010000002", "SAV-REG", "IDR", 10350000, 7800000, last="2026-01-30")
acct("001400000003", "0010000003", "SAV-REG", "IDR", 2550000, 5600000, last="2026-01-30")
acct("001410000001", "0010000004", "GIR-REG", "IDR", 29150000, 29300000, last="2026-01-30")
acct("001400000005", "0010000005", "SAV-REG", "IDR", 1000000)
acct("001400000006", "0010000006", "SAV-REG", "IDR", 2000000, status="DORMANT", last="2020-11-30", opened="2019-03-01")
acct("001400000007", "0010000007", "SAV-REG", "IDR", 3000000, restriction="DEBIT")
acct("001420000001", "0010000001", "SAV-FCY", "USD", 1000)
acct("001420000002", "0010000002", "SAV-FCY", "SGD", 500)
acct("001420000003", "0010000003", "SAV-FCY", "EUR", 300)
acct("002400000001", "0020000001", "SAV-REG", "IDR", 15000000)
acct("002400000002", "0020000002", "SAV-REG", "IDR", 4250000, last="2025-02-03")
acct("002420000001", "0020000001", "SAV-FCY", "USD", 5000)
acct("003410000001", "0030000001", "GIR-REG", "IDR", 850000000)
acct("003400000001", "0030000002", "SAV-REG", "IDR", 6400000)

TD_NO, TD_P, TD_RATE, TD_START = "001500000001", D(10000000), D("3.25"), date(2026, 1, 2)
TD_MATURITY = plus_months(TD_START, 1)
raw = rnd(TD_P * TD_RATE * (BUSINESS_DATE - TD_START).days / D(36500), 6)
acct(TD_NO, "0010000001", "TD-01M", "IDR", TD_P, last="2026-01-02")
accounts[-1].update({"openedOn": str(TD_START), "accruedInterest": str(raw), "accruedPosted": m(rnd(raw))})
term_deposits = [{"accountNo": TD_NO, "linkedAccountNo": "001400000001", "principal": m(TD_P), "rate": "3.250000",
                  "termMonths": 1, "startDate": str(TD_START), "maturityDate": str(TD_MATURITY),
                  "instruction": "ROLLOVER_PRINCIPAL", "status": "ACTIVE"}]


def schedule(principal, rate, months, start):
    i = rnd(rate / D(1200), 12)
    factor = D(1)
    for _ in range(months):
        factor = rnd(factor * (1 + i), 12)
    payment = rnd(rnd(principal * i * factor, 6) / (factor - 1))
    left, rows = principal, []
    for k in range(1, months + 1):
        interest = rnd(left * i)
        part = left if k == months else payment - interest
        rows.append({"number": k, "dueDate": str(plus_months(start, k)), "principal": m(part), "interest": m(interest),
                     "status": "SCHEDULED"})
        left -= part
    assert left == 0
    return payment, rows


LN_NO, LN_P, LN_START = "001700000001", D(12000000), date(2026, 1, 2)
payment, rows = schedule(LN_P, D(12), 12, LN_START)
acct(LN_NO, "0010000002", "LN-ANN", "IDR", LN_P, last="2026-01-02")
accounts[-1]["openedOn"] = str(LN_START)
loans = [{"accountNo": LN_NO, "settlementAccountNo": "001400000002", "principal": m(LN_P), "rate": "12.000000",
          "penaltyRate": "5.000000", "termMonths": 12, "startDate": str(LN_START), "payment": m(payment),
          "status": "ACTIVE", "instalments": rows}]

journals = []


def line(branch, gl, side, currency, amount, account=None):
    return {"branch": branch, "gl": gl, "accountNo": account, "currency": currency, "drCr": side, "amount": m(amount)}


def journal(code, day, origin, lines, maker="SEED", channel="BATCH", narrative="", posted=None):
    number = 40001 + len(journals)
    totals = {}
    for entry in lines:
        key = (entry["branch"], entry["currency"])
        totals[key] = totals.get(key, 0) + (1 if entry["drCr"] == "D" else -1) * D(entry["amount"])
    assert not any(totals.values()), (number, totals)
    journals.append({"reference": f"NX{number}", "txnCode": code, "businessDate": str(day), "originBranch": origin,
                     "channel": channel, "maker": maker, "checker": None, "narrative": narrative,
                     "postedAt": posted or f"{day}T08:00:00+07:00", "lines": lines})


VAULT = {"001": D(2000000000), "002": D(5000000000), "003": D(1500000000)}
index = {a["accountNo"]: a for a in accounts}


def deposits(branch, currency):
    return [(n, v) for n, v in opening.items() if n[:3] == branch and index[n]["currency"] == currency
            and index[n]["productCode"] in ("SAV-REG", "GIR-REG", "SAV-FCY")]


for branch, currency in [("001", "IDR"), ("001", "USD"), ("001", "SGD"), ("001", "EUR"), ("002", "IDR"), ("002", "USD"), ("003", "IDR")]:
    items = deposits(branch, currency)
    total = sum(v for _, v in items)
    vault = VAULT[branch] if currency == "IDR" else total
    lines = [line(branch, "1010", "D", currency, vault)]
    lines += [line(branch, CONTROL[index[n]["productCode"]], "C", currency, v, n) for n, v in items]
    if vault > total:
        lines.append(line(branch, "3010", "C", currency, vault - total))
    journal("OPN", PRIOR_DATE, branch, lines, narrative=f"Opening position {branch} {currency}")
rails = {"1030": 2000000000, "1110": 20000000000, "1120": 20000000000, "1130": 50000000000, "1140": 1000000000}
journal("OPN", PRIOR_DATE, "000", [line("000", g, "D", "IDR", v) for g, v in rails.items()]
        + [line("000", "3010", "C", "IDR", sum(rails.values()))], narrative="Opening settlement positions")
journal("OPN", PRIOR_DATE, "001", [line("001", "1200", "D", "IDR", LN_P, LN_NO), line("001", "3010", "C", "IDR", LN_P)],
        narrative="Opening loan principal")
journal("OPN", PRIOR_DATE, "001", [line("001", "1010", "D", "IDR", TD_P), line("001", "2030", "C", "IDR", TD_P, TD_NO)],
        narrative="Opening term deposit")
journal("ACT", PRIOR_DATE, "000", [line("001", "5020", "D", "IDR", rnd(raw)), line("001", "2100", "C", "IDR", rnd(raw))],
        maker="BATCH", narrative="Term deposit accrual to 2026-01-30")
TILL = D(100000000)
journal("TIL", BUSINESS_DATE, "001", [line("001", "1020", "D", "IDR", TILL), line("001", "1010", "C", "IDR", TILL)],
        maker="TELLER01", channel="TELLER", narrative="Till open", posted=f"{BUSINESS_DATE}T08:05:00+07:00")
A, B, C_, T = "001400000001", "001400000002", "001400000003", "001410000001"
for amount, src, dst, clock in [(2500000, B, C_, "09:14"), (700000, A, B, "10:09"), (300000, T, A, "11:18"),
                                (450000, C_, T, "12:57"), (1000000, B, C_, "13:42"), (250000, A, B, "14:26")]:
    journal("TRF", BUSINESS_DATE, "001",
            [line("001", CONTROL[index[src]["productCode"]], "D", "IDR", amount, src),
             line("001", CONTROL[index[dst]["productCode"]], "C", "IDR", amount, dst)],
            maker="TELLER01", channel="TELLER", narrative="Internal transfer", posted=f"{BUSINESS_DATE}T{clock}:00+07:00")

check = dict.fromkeys(index, D(0))
for item in journals:
    for entry in item["lines"]:
        if entry["accountNo"]:
            sign = 1 if (entry["drCr"] == "C") != (index[entry["accountNo"]]["productCode"] == "LN-ANN") else -1
            check[entry["accountNo"]] += sign * D(entry["amount"])
for number, value in check.items():
    assert m(value) == index[number]["ledgerBalance"], (number, value, index[number]["ledgerBalance"])

fx = []
for day, usd, sgd, eur in [("2026-01-28", 16740, 13040, 19610), ("2026-01-29", 16755, 13055, 19635), ("2026-01-30", 16750, 13050, 19625)]:
    for code, mid, half in [("USD", usd, 100), ("SGD", sgd, 100), ("EUR", eur, 175)]:
        fx.append({"currency": code, "rateDate": day, "buy": f"{mid - half}.000000", "mid": f"{mid}.000000", "sell": f"{mid + half}.000000"})

seed = {
    "name": "core", "synthetic": True, "businessDate": str(BUSINESS_DATE), "dayState": "OPEN",
    "previousBusinessDate": str(PRIOR_DATE), "nextReferenceNumber": 40001 + len(journals),
    "users": users, "customers": customers, "accounts": accounts, "termDeposits": term_deposits, "loans": loans,
    "tills": [{"userId": "TELLER01", "branch": "001", "businessDate": str(BUSINESS_DATE), "currency": "IDR",
               "opening": m(TILL), "cashIn": "0.00", "cashOut": "0.00", "status": "OPEN"}],
    "virtualAccounts": [
        {"vaNo": "88001000000001", "name": "Tirta Niaga invoices", "accountNo": T, "status": "ACTIVE"},
        {"vaNo": "88003000000001", "name": "Bahari Logistik freight", "accountNo": "003410000001", "status": "ACTIVE"}],
    "billers": [{"billerCode": "PWR01", "name": "Nusa Power (synthetic)"}, {"billerCode": "WTR01", "name": "Citra Water (synthetic)"},
                {"billerCode": "NET01", "name": "Lintas Net (synthetic)"}],
    "merchants": [{"merchantId": "QR0001", "name": "Kopi Braga (synthetic)", "city": "Bandung"},
                  {"merchantId": "QR0002", "name": "Batik Trusmi Stall (synthetic)", "city": "Cirebon"}],
    "fxRates": fx, "journals": journals,
}
text = json.dumps(seed, indent=1, ensure_ascii=False) + "\n"
if "--check" in sys.argv:
    sys.exit(0 if OUT.read_text() == text else "seed-core.json is stale")
OUT.write_text(text)
print(f"{OUT.relative_to(ROOT)}: {len(customers)} customers, {len(accounts)} accounts, {len(journals)} journals, "
      f"TD accrued {raw} posted {rnd(raw)}, loan payment {payment}")
