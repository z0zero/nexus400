"""Scenario execution, expectation checks and the normalised state document (SPEC section 11)."""
import json
import re
from collections import Counter

from . import CONTRACTS
from .bank import Bank
from .engine import Oracle
from .money import ZERO, text

SCENARIOS = CONTRACTS / "fixtures" / "scenarios"
EXPECTED = CONTRACTS / "fixtures" / "expected"
ENGINE = {"provenance": "ORACLE", "name": "nexus400-oracle"}
PLACEHOLDER = re.compile(r"\$\{([^.}]+)\.([^}]+)\}")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def scenario_paths():
    return sorted(SCENARIOS.glob("SC-*.json"))


class Run:
    """One executed scenario: normalised document, problems found and the trace used for coverage."""

    def __init__(self, scenario):
        self.scenario, self.problems, self.trace = scenario, [], []
        self.oracle = Oracle(scenario.get("seedOverrides"))
        self.bank, self.results = self.oracle.bank, {}
        self.labels = {}
        steps = [self._step(step) for step in scenario["steps"]]
        self.document = {"scenario": scenario["id"], "engine": ENGINE, "steps": steps, **self._state()}
        self._check_anchors(scenario.get("anchors", {}))

    # ---- steps -------------------------------------------------------------------------------------

    def _step(self, step):
        expected, count = step["expect"], step.get("repeat")
        first, outcomes = len(self.bank.journals), []
        for number in range(1, (count or 1) + 1):
            key = f"{step['requestKey']}-{number}" if count and step.get("distinctKeys") else step["requestKey"]
            result = self.oracle.execute(step["operation"], step["actor"], step["channel"], key, self._resolve(step["payload"]),
                                         step.get("fault"))
            outcomes.append(result)
            self.trace.append((step["operation"], result))
        self.results[step["id"]] = outcomes[-1]
        self._label_journals(first, by_content=bool(count))
        if count:
            counts = dict(sorted(Counter(map(count_key, outcomes)).items()))
            self._compare(step["id"], "counts", expected.get("counts"), counts)
            return {"id": step["id"], "counts": counts}
        result = outcomes[0]
        self._compare(step["id"], "status", expected.get("status"), result["status"])
        self._compare(step["id"], "error", expected.get("error"), result["error"])
        self._compare(step["id"], "replayed", expected.get("replayed", False), result["replayed"])
        return {"id": step["id"], "status": result["status"], "error": result["error"], "field": result["field"],
                "replayed": result["replayed"], "businessDate": result["businessDate"],
                "auditDate": self.bank.audit[-1]["business_date"], "journal": self.labels.get(result["reference"]), "result": sorted(result["result"]) or None}

    def _resolve(self, value):
        if isinstance(value, dict):
            return {k: self._resolve(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self._resolve(v) for v in value]
        return PLACEHOLDER.sub(self._lookup, value) if isinstance(value, str) else value

    def _lookup(self, match):
        """Walk ${stepId.path}. A numeric path part selects an array element, for example result.riskFlags.0."""
        found = self.results[match[1]]
        for part in match[2].split("."):
            found = found[int(part)] if part.isdigit() else found[part]
        return found

    def _label_journals(self, first, by_content):
        created = self.bank.journals[first:]
        if by_content:
            created = sorted(created, key=lambda j: json.dumps(self._journal(j, None), sort_keys=True))
        for journal in created:
            self.labels[journal.reference] = f"J{len(self.labels) + 1}"

    # ---- normalised state --------------------------------------------------------------------------

    def _journal(self, journal, label):
        order = sorted(journal.lines, key=lambda e: (e.branch, e.gl, e.account or "", e.currency, e.side, e.amount))
        return {"label": label, "txnCode": journal.code, "businessDate": str(journal.date), "originBranch": journal.origin,
                "narrative": journal.narrative, "reversalOf": self.labels.get(journal.reversal_of, journal.reversal_of),
                "lines": [{"branch": e.branch, "gl": e.gl, "accountNo": e.account, "currency": e.currency, "drCr": e.side,
                           "amount": text(e.amount)} for e in order]}

    def _state(self):
        bank, seed = self.bank, Bank()
        created = sorted(((int(self.labels[j.reference][1:]), j) for j in bank.journals[bank.seed_journals:]), key=lambda p: p[0])
        return {
            "journals": [self._journal(j, self.labels[j.reference]) for _, j in created],
            "accounts": [{"accountNo": no, "currency": a.currency, "ledger": text(a.ledger), "available": text(bank.available(a)),
                          "status": a.status, "restriction": a.restriction, "accruedInterest": text(a.accrued, 6),
                          "accruedPosted": text(a.posted)} for no, a in sorted(bank.accounts.items())],
            "gl": {"/".join(key): text(value) for key, value in sorted(bank.gl.items()) if value},
            "termDeposits": changed(bank.deposits, seed.deposits, deposit_view),
            "loans": changed(bank.loans, seed.loans, loan_view),
            "batches": [batch_view(run) for run in bank.batch_runs.values()],
            "openItems": {
                "approvals": sorted(a.command.operation for a in bank.approvals.values() if a.status == "PENDING"),
                "exceptions": sorted(e.type for e in bank.exceptions.values() if e.status == "OPEN"),
                "suspense": sorted(f"{text(s.amount)}:{s.reason}" for s in bank.suspense.values() if s.status == "OPEN"),
                "orders": sorted(f"{o.rail}:{text(o.amount)}:{o.status}" for o in bank.orders.values()),
                "riskFlags": sorted(f"{f.rule}:{text(f.amount)}" for f in bank.risk_flags.values() if f.status == "OPEN"),
                "holds": sorted(f"{h.account}:{text(h.amount)}" for h in bank.holds.values() if h.status == "ACTIVE"),
                "tills": sorted(f"{t.user}:{text(bank.expected_cash(t))}" for t in bank.tills if t.status == "OPEN")},
            "day": {"businessDate": str(bank.today), "state": bank.day_state}}

    # ---- checks ------------------------------------------------------------------------------------

    def _compare(self, where, what, expected, actual):
        if expected != actual:
            self.problems.append(f"{where}: {what} expected {expected}, got {actual}")

    def _check_anchors(self, anchors):
        ledger = {a["accountNo"]: a["ledger"] for a in self.document["accounts"]}
        for number, value in anchors.get("ledger", {}).items():
            self._compare("anchor", f"ledger {number}", value, ledger.get(number))
        for key, value in anchors.get("gl", {}).items():
            self._compare("anchor", f"gl {key}", value, self.document["gl"].get(key, text(ZERO)))
        if "journalCount" in anchors:
            self._compare("anchor", "journalCount", anchors["journalCount"], len(self.document["journals"]))
        differences = [c for c in self.bank.reconcile() if c[1] != "PASS"]
        self._compare("reconciliation", "failing checks", [], differences)


def count_key(result):
    """STATUS:replayed for a replay, STATUS:SYMBOL for an error, STATUS otherwise. Each command has one key."""
    if result["replayed"]:
        return f"{result['status']}:replayed"
    return f"{result['status']}:{result['error']}" if result["error"] else result["status"]


def changed(current, seeded, view):
    views = {number: view(item) for number, item in sorted(current.items())}
    return [v for number, v in views.items() if number not in seeded or v != view(seeded[number])]


def batch_view(run):
    return {"kind": run.kind, "businessDate": str(run.date), "status": run.status, "attempts": run.attempts,
            "steps": [f"{s.name}:{s.status}:{s.items}:{s.journals}" for s in run.steps]}


def deposit_view(t):
    return {"accountNo": t.no, "status": t.status, "principal": text(t.principal), "rate": text(t.rate, 6),
            "startDate": str(t.start), "maturityDate": str(t.maturity), "instruction": t.instruction}


def loan_view(loan):
    return {"accountNo": loan.no, "status": loan.status, "payment": text(loan.payment),
            "instalments": [f"{r.number}:{r.status}:{r.due}:{text(r.principal)}:{text(r.interest)}" for r in loan.instalments]}
