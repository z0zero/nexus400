# Observability

How an operator sees whether the server works, what it did, and what became of one request. It describes the Java and PostgreSQL
reference mode. Limits, network and time limits are in [server/docs/operation.md](../server/docs/operation.md).

## Where to look

| Question | Place |
|---|---|
| Does the process live? | `GET :8081/actuator/health/liveness` |
| Can it take commands? | `GET :8081/actuator/health/readiness`, 200 or 503. It asks the engine, and the engine asks the database |
| Which build answers? | `GET :8081/actuator/info`, and for signed-in users `GET :8080/api/v1/system/info` |
| What is growing? | `GET :8081/actuator/prometheus` |
| What happened to one request? | The log, the audit trail and the journal, by its correlation id |

Port 8081 has no sign-in. It listens on the loopback interface unless `NEXUS_MANAGEMENT_ADDRESS` says otherwise.

## One identifier from the request to the journal

A caller may send `X-Correlation-Id` with up to 64 characters of `[A-Za-z0-9._:-]`. Without one, or with one that does not fit, the
server creates a UUID. The identifier comes back in the header of every answer and in the body of every command, and it is stored in
every log line of the request, in its audit record and in the journal it posts.

It is not the request key. The key says "this is the same business request" and prevents a second posting. The correlation id says "this
is the same call". A client that repeats a request keeps the key and gets a new correlation id.

| | Request key | Correlation id |
|---|---|---|
| Header | `Idempotency-Key` | `X-Correlation-Id` |
| Chosen by | the client, required for commands | the client or the server |
| After a repetition | the same | a new one |
| Journal | `request_key` | `correlation_id` of the call that posted |
| Audit trail | one record per call, all with this key | one record per call |

## Log

One JSON object per line in the Elastic Common Schema, with the additional fields `correlationId`, `operation`, `status`, `errorCode`,
`user`, `reference`, `replayed`, `attempts` and `durationMs`. Payloads, tokens and passwords are not logged; `CommandApiIT` checks it for
a transfer.

## Metrics, dashboard and alerts

[operation.md](../server/docs/operation.md#metrics) lists the metrics of the bank. `deploy/observability` holds definitions for
Prometheus and Grafana that use them:

```
docker compose --file compose.yaml --file deploy/observability/compose.yaml up --detach --wait
```

Prometheus then answers on `127.0.0.1:9090` and Grafana, for reading only, on `127.0.0.1:3000`.

| Alert | Severity | Fires when |
|---|---|---|
| `ServerDoesNotAnswer` | page | the management port has not answered for a minute |
| `OutcomeUnknown` | page | the connection broke during a command, so it may be posted |
| `CommandFailedInside` | page | a command ended with `INTERNAL_ERROR` |
| `BooksDoNotAgree` | page | a reconciliation on request found a difference |
| `BatchStopped` | page | a batch step failed; a refused precheck, for example an open till, is no alarm |
| `LocksExhausted` | ticket | more than five commands in ten minutes gave up with `CONCURRENCY_EXHAUSTED` |
| `CommandsAreSlow` | ticket | one command in twenty took longer than a second, for ten minutes, batches left out |
| `ConnectionsRunOut` | ticket | requests have waited for a database connection for two minutes |

Two tests keep the definitions honest. `alerts.test.yml` tries every rule with invented series, also the first event of a series that did
not exist before. `MetricsIT` fails when a rule or a panel names a metric that the running server does not have.

Not part of this repository: a place that receives the alerts, one that keeps the logs, and traces across several services. The bank is
one process, so the correlation id does the work of a trace.

## A failed command, followed from end to end

The server wrote everything below. `python3 tools/quality/walk.py` runs the steps against a fresh sandbox, checks each answer and writes
this section again. It fails when the server behaves differently.

<!-- walk: written by tools/quality/walk.py -->

Recorded on 2026-12-29 05:47 UTC from commit `0b47fcc37935` in reference mode: PostgreSQL 17.12, server and database in containers on one machine.

### 1. The command fails

The administrator arms a fault point of the sandbox. It breaks the next command after its last statement and before its commit.

```
POST /api/v1/sandbox/faults

{"point": "BEFORE_COMMIT", "remaining": 1}
```

A teller transfers IDR 500,000. The caller chooses both identifiers.

```
POST /api/v1/commands/transfer-internal
Idempotency-Key: walk-0001-transfer
X-Correlation-Id: walk-first

{"fromAccountNo": "001400000001", "toAccountNo": "001400000002", "amount": "500000"}
```

The answer has the HTTP status 500, and `X-Correlation-Id` returns the same identifier.

```json
{
  "status": "FAILED",
  "operation": "TRANSFER_INTERNAL",
  "requestKey": "walk-0001-transfer",
  "reference": null,
  "approvalId": null,
  "businessDate": "2026-01-30",
  "executionMode": "REFERENCE",
  "replayed": false,
  "correlationId": "walk-first",
  "attempts": 1,
  "error": {
    "code": "NXB9003",
    "symbol": "FAULT_INJECTED",
    "message": "A sandbox fault stopped the posting. Nothing was committed.",
    "field": null,
    "detail": "Fault point BEFORE_COMMIT."
  },
  "result": null
}
```

### 2. The log

All lines with this correlation id:

```json
{
  "@timestamp": "2026-12-29T05:47:28.338813848Z",
  "log": {
    "level": "INFO",
    "logger": "io.nexus400.api.command.CommandService"
  },
  "process": {
    "pid": 1,
    "thread": {
      "name": "http-nio-0.0.0.0-8080-exec-9"
    }
  },
  "service": {
    "name": "nexus400-server",
    "version": "1.0.0-SNAPSHOT"
  },
  "message": "Command TRANSFER_INTERNAL ended as FAILED",
  "correlationId": "walk-first",
  "operation": "TRANSFER_INTERNAL",
  "status": "FAILED",
  "errorCode": "FAULT_INJECTED",
  "user": "TELLER01",
  "reference": null,
  "replayed": false,
  "attempts": 1,
  "durationMs": 90,
  "ecs": {
    "version": "8.11"
  }
}
```

The payload is not in it, and neither are account numbers or the amount.

### 3. The audit trail and the books

The transfer was rolled back. The refusal has an audit record of its own, written in a new transaction:

```json
{
  "audit_no": 2,
  "user_id": "TELLER01",
  "operation": "TRANSFER_INTERNAL",
  "request_key": "walk-0001-transfer",
  "outcome": "FAILED",
  "replayed": false,
  "error_code": "NXB9003",
  "reference": null,
  "correlation_id": "walk-first"
}
```

No journal carries the identifier, and the balance of the debited account is still 12500000.00. The key was not used up:

```
GET /api/v1/requests/walk-0001-transfer

404 NOT_FOUND
```

### 4. The metrics

What an alert or a dashboard sees:

```
nexus_command_outcomes_total{application="nexus400-server",operation="TRANSFER_INTERNAL",outcome="FAULT_INJECTED"} 1.0
```

### 5. The same request again

The client repeats the request with the same key. It is a new request, so it has a correlation id of its own.

```
POST /api/v1/commands/transfer-internal
Idempotency-Key: walk-0001-transfer
X-Correlation-Id: walk-second

{"fromAccountNo": "001400000001", "toAccountNo": "001400000002", "amount": "500000"}
```

```json
{
  "status": "POSTED",
  "operation": "TRANSFER_INTERNAL",
  "requestKey": "walk-0001-transfer",
  "reference": "NX40020",
  "approvalId": null,
  "businessDate": "2026-01-30",
  "executionMode": "REFERENCE",
  "replayed": false,
  "correlationId": "walk-second",
  "attempts": 1,
  "error": null,
  "result": null
}
```

Now a journal exists. It and its audit record name the second request:

```json
{
  "reference": "NX40020",
  "txn_code": "TRF",
  "maker": "TELLER01",
  "request_key": "walk-0001-transfer",
  "correlation_id": "walk-second"
}
```

```json
{
  "audit_no": 3,
  "user_id": "TELLER01",
  "operation": "TRANSFER_INTERNAL",
  "request_key": "walk-0001-transfer",
  "outcome": "POSTED",
  "replayed": false,
  "error_code": null,
  "reference": "NX40020",
  "correlation_id": "walk-second"
}
```

### 6. And once more

A third request with this key posts nothing. It gets the stored result with `replayed` set. Its audit record keeps the identifier of the request that asked:

```json
{
  "audit_no": 4,
  "user_id": "TELLER01",
  "operation": "TRANSFER_INTERNAL",
  "request_key": "walk-0001-transfer",
  "outcome": "POSTED",
  "replayed": true,
  "error_code": null,
  "reference": "NX40020",
  "correlation_id": "walk-third"
}
```

```
nexus_command_outcomes_total{application="nexus400-server",operation="TRANSFER_INTERNAL",outcome="FAULT_INJECTED"} 1.0
nexus_command_outcomes_total{application="nexus400-server",operation="TRANSFER_INTERNAL",outcome="POSTED"} 2.0
nexus_command_replays_total{application="nexus400-server",operation="TRANSFER_INTERNAL"} 1.0
```

### 7. The database is away

After `docker compose stop database` the process still lives, so nobody has to restart it, but it is not ready:

```
GET /actuator/health/liveness

200 {"status": "UP"}
```

```
GET /actuator/health/readiness

503 {"components": {"engine": {"status": "DOWN"}, "readinessState": {"status": "UP"}}, "status": "DOWN"}
```

A command is answered after a few seconds. Nothing was posted, and the same key may be used again:

```json
{
  "code": "NXB9999",
  "symbol": "INTERNAL_ERROR",
  "message": "An unexpected error occurred. Nothing was committed.",
  "field": null,
  "detail": "The database is not reachable."
}
```

It cannot be audited, because the audit trail is in the same database. The log is the only trace. The connection pool wrote 19 lines about connections that were closed, and the engine these:

```
ERROR ReferenceEngine: Command TRANSFER_INTERNAL could not reach the database: Could not open JDBC Connection for transaction
INFO  CommandService: Command TRANSFER_INTERNAL ended as FAILED
```

<!-- end of walk -->
