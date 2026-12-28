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
<!-- end of walk -->
