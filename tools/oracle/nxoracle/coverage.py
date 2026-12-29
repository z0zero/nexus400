"""Coverage of operations, error symbols, transaction codes and batch steps by the scenario set, and what it cannot reach."""
from .batch import STEPS
from .money import catalog

REASONS = {
    "UNAUTHENTICATED": "Raised before a command exists. Covered by API security tests.",
    "NOT_FOUND": "Raised by queries only. Covered by API query tests.",
    "CONCURRENCY_EXHAUSTED": "Needs repeated database conflicts. Covered by engine concurrency tests, not by a sequential oracle.",
    "NATIVE_UNAVAILABLE": "Transport state of the native mode. Covered by adapter tests.",
    "NATIVE_OPERATION_UNSUPPORTED": "Transport state of the native mode. Covered by adapter tests.",
    "OUTCOME_UNKNOWN": "A lost connection has no contract input that triggers it. Covered by tests of the server and the adapter.",
    "INTERNAL_ERROR": "Unexpected failures have no contract input that triggers them.",
    "OPN": "Opening balances exist only in the seed.",
}

ENGINE_TESTS = [
    ("Lock order and state read under the lock", "Concurrency test with opposite transfers, cash, holds and closings on the same accounts"),
    ("Bounded retry and CONCURRENCY_EXHAUSTED", "Concurrency test that provokes deadlocks and lock wait timeouts"),
    ("Duplicates of a running command wait and return its result", "Concurrency test with a duplicate sent before the first commit"),
    ("One reversal per journal and one open till per user", "Concurrency test with simultaneous requests, and a test of the unique constraints"),
    ("Journal number order is balance order of an account", "Concurrency test that recomputes balances in number order"),
    ("No posting commits after the day left OPEN", "Concurrency test with postings during EOD PRECHECK"),
    ("One batch command at a time, resume after a stopped process", "Process test with two runners and one killed between steps"),
    ("Effects, markers and step record commit together", "Recovery test that stops the process inside a batch step"),
    ("RECONCILE reads one consistent state", "Concurrency test with postings during the checks"),
    ("Late adapter answer, answer after the sweep and RAIL_MISMATCH", "Integration test with a delayed adapter, for each order state and for a day that is not OPEN"),
    ("Rejection of a SETTLED order with an open RAIL_MISMATCH", "Integration test after a contradicting answer. The oracle covers the postings in a unit test"),
    ("The stored result changes with the adapter answer, not with ORDER_RESOLVE or the sweep", "Integration test of GET /api/v1/requests/{requestKey}"),
    ("A failing check opens one exception and does not fail RECONCILE", "Integration test on a balance changed behind the engine"),
    ("Maker, checker, channel, request key and origin branch of a journal", "Integration test of the journal view after an approval and after an adapter answer"),
    ("The user who closed a till", "Integration test of the till view"),
    ("Audit record of every outcome, replays included, and its payload digest", "Integration test of the audit view"),
    ("Sealed text, chain of digests and records written after the seal", "Integration test that recomputes the digests from the audit view"),
    ("No lower audit number commits after a seal", "Concurrency test with commands during AUDIT_SEAL"),
    ("Audit records cannot be changed or deleted", "Database test"),
    ("GL_SNAPSHOT per date, batch kind, branch, GL and currency", "Integration test of the snapshot view after EOD, EOM and EOY of one date"),
    ("Capitalisation, fee and accrual markers", "Recovery test that repeats a step after its commit"),
    ("Sandbox controls switched off", "Configuration test: faults, failAtStep and the sandbox endpoints are refused"),
    ("Role changes apply at the next sign-in", "API security test"),
]


def build(runs):
    """runs is a list of executed scenarios. Returns the coverage document."""
    operations = {o["code"]: {"succeeded": [], "rejected": []} for o in catalog("operations")["operations"]}
    errors = {e["symbol"]: [] for e in catalog("errors")["errors"]}
    codes = {t["code"]: [] for t in catalog("txn-codes")["txnCodes"]}
    steps = {f"{kind}.{name}": [] for kind, items in STEPS.items() for name, _ in items}
    for run in runs:
        number = run.scenario["id"][:6]
        for operation, result in run.trace:
            if result["error"]:
                add(errors[result["error"]], number)
                add(operations[operation]["rejected"], number)
            elif result["status"] != "PENDING_APPROVAL":
                add(operations[operation]["succeeded"], number)
                if operation == "APPROVE":
                    add(operations[result["effectOperation"]]["succeeded"], number)
            elif not result["replayed"]:
                operations[operation].setdefault("pending", [])
                add(operations[operation]["pending"], number)
        for journal in run.document["journals"]:
            add(codes[journal["txnCode"]], number)
        for (kind, _), batch_run in run.bank.batch_runs.items():
            for step in batch_run.steps:
                if step.status == "COMPLETED":
                    add(steps[f"{kind}.{step.name}"], number)
    missing = [k for group in (errors, codes, steps) for k, v in group.items() if not v]
    missing += [k for k, v in operations.items() if not v["succeeded"]]
    return {"note": "Generated by tools/oracle/run.py --all --write. Scenario numbers refer to contracts/fixtures/scenarios.",
            "scenarios": {r.scenario["id"][:6]: r.scenario["title"] for r in runs},
            "operations": operations, "errors": errors, "transactionCodes": codes, "batchSteps": steps,
            "uncovered": {name: REASONS.get(name, "UNEXPLAINED") for name in missing},
            "engineTests": [{"rule": rule, "test": test} for rule, test in ENGINE_TESTS]}


def add(items, number):
    if number not in items:
        items.append(number)
