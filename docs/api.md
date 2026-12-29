# REST interface

The server offers one interface for every engine. A client sends a change as a command and reads data with queries. The
interface is the same whether the Java engine or the programs on an IBM i do the work. The response says which one it was.

- [nexus400.yaml](../contracts/openapi/nexus400.yaml) is the OpenAPI document with every path, field, permission and answer.
- [SPEC.md](../contracts/SPEC.md) decides what a command means. Section 4 has the rules for command processing.

This document explains how a client uses the interface correctly. The commands were run with `curl` and `jq` against the
reference engine, started with `docker compose up --wait server` and the data of the seed. With the native engine they are
[NATIVE VERIFICATION PENDING](evidence.md#status-labels).

```sh
API=http://127.0.0.1:8080/api/v1
```

## Sign in

```sh
sign_in() {
  curl -s $API/auth/login -H 'Content-Type: application/json' \
    -d "{\"userId\":\"$1\",\"password\":\"nexus400-sandbox\"}" | jq -r .token
}
TELLER=$(sign_in TELLER01)
HEAD=$(sign_in HEADTLR01)
```

Every other request carries `Authorization: Bearer <token>`. A token is valid for eight hours unless the configuration says
otherwise, and it keeps the role that the user had at sign-in. The server does not store sessions, so there is no sign-out. The
answer to the sign-in also has the permissions and the posting authority of the user, which a client uses to hide what the user
cannot do. The server checks every request again.

The password is the one of the sandbox. A server outside of a sandbox has no such users.

## Roles

A role gives permissions such as `transfer:post`. The OpenAPI document names the permission of each path as `x-permission`.
[roles.json](../contracts/catalog/roles.json) has the full list.

| Role | Example user | Work | Scope |
| --- | --- | --- | --- |
| `CUSTOMER_SERVICE` | `CSR01` | Customer files, accounts, holds, deposits | Branch |
| `TELLER` | `TELLER01` | Cash, transfers, payments, currency deals | Branch |
| `HEAD_TELLER` | `HEADTLR01` | The work of a teller, tills of others, approvals | Branch |
| `BRANCH_MANAGER` | `BRMGR01` | Approvals of high amounts, branch and financial reports | Branch |
| `LOAN_OFFICER` | `LOANOFC01` | Loans | Branch |
| `BACK_OFFICE` | `BACKOFC01` | Payment orders, payroll, suspense, reconciliation, risk flags | Bank |
| `FINANCE` | `FINANCE01` | General ledger, manual journals, currency rates | Bank |
| `AUDITOR` | `AUDITOR01` | Reads everything, changes nothing | Bank |
| `OPERATOR` | `OPER01` | Batch runs, reconciliation | Bank |
| `ADMIN` | `ADMIN01` | Parameters, control of the sandbox | Bank |

An eleventh role, `CHANNEL`, is no person. It is the identity of the synthetic adapters for ATM, mobile, web and incoming
payments.

## Send a command

A command is `POST /api/v1/commands/{operation}` with a payload and an `Idempotency-Key`, the request key. The key has 8 to 64
characters out of `A-Z a-z 0-9 . _ : -`. A client creates one key for one thing that a person wants to happen once.

```sh
curl -s $API/commands/transfer-internal \
  -H "Authorization: Bearer $TELLER" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: rent-2026-01-a' \
  -d '{"fromAccountNo":"001400000001","toAccountNo":"001400000002","amount":"250000","narrative":"Rent"}' | jq
```

```json
{
  "status": "POSTED",
  "operation": "TRANSFER_INTERNAL",
  "requestKey": "rent-2026-01-a",
  "reference": "NX40019",
  "approvalId": null,
  "businessDate": "2026-01-30",
  "executionMode": "REFERENCE",
  "replayed": false,
  "correlationId": "ad122601-94f4-47c2-81b2-5661ba083712",
  "attempts": 1,
  "error": null,
  "result": null
}
```

- **Amounts are text**, such as `"250000"` or `"19.95"`. A JSON number is refused with `AMOUNT_INVALID`, because many JSON
  libraries turn numbers into floating point. Answers always have two decimals.
- **`executionMode`** names the engine that did the work. The header `X-Nexus-Execution-Mode` says the same on every answer. An
  engine never hands a command to another one.
- **`X-Nexus-Channel`** is optional and defaults to `TELLER`. Staff may also send `5250`. The service identity has to name its
  channel, for example `ATM`.
- **`X-Correlation-Id`** is optional. The server creates one when it is missing and writes it to the answer, the audit record,
  the journal and the log.
- Unknown fields are refused, so a spelling mistake cannot go unnoticed.

## The envelope

Every outcome of a command has the form above, errors included.

| `status` | HTTP | Meaning | Stored under the key |
| --- | --- | --- | --- |
| `POSTED` | 200 | A journal was posted. `reference` names it. | Yes |
| `COMPLETED` | 200 | The command is done and has no journal of its own. | Yes |
| `PENDING_APPROVAL` | 202 | A second person has to decide. `approvalId` names the request. No money is reserved. | Yes |
| `REJECTED` | 4xx | A rule refused the command. Only an audit record was written. | No |
| `FAILED` | 5xx | A technical error stopped the command. | No |

## Replays

The same request with the same key does nothing a second time. It returns the stored result with `"replayed": true`.

```sh
TRANSFER='{"fromAccountNo":"001400000001","toAccountNo":"001400000002","amount":"250000","narrative":"Rent"}'
curl -s $API/commands/transfer-internal -H "Authorization: Bearer $TELLER" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: rent-2026-01-a' -d "$TRANSFER" | jq -c '[.status, .reference, .replayed]'
```

```json
["POSTED","NX40019",true]
```

Another content under a used key is refused, whoever sends it:

```sh
curl -s $API/commands/transfer-internal -H "Authorization: Bearer $TELLER" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: rent-2026-01-a' -d "${TRANSFER/250000/260000}" | jq -c '[.status, .error.symbol]'
```

```json
["REJECTED","IDEMPOTENCY_KEY_REUSED"]
```

The comparison covers operation, user, channel and payload. `"250000"` and `"250000.00"` are the same amount. When two equal
requests arrive at the same time, the second waits for the first and returns its result.

## Errors

A command puts its error into the envelope. A query answers with `{"error": {...}, "correlationId": "..."}`. Both have the same
error object:

```json
{"code":"NXB1106","symbol":"INSUFFICIENT_FUNDS","message":"The available balance is not sufficient.","field":"amount","detail":"Available 12250000.00, required 900000000.00."}
```

Programs decide by `symbol`. `message` is for people and follows `Accept-Language` with English and Indonesian. `field` names the
request field to correct and is `null` when no single field is to blame. `detail` explains the case to a person, may be `null`, and
each engine words it in its own way. [errors.json](../contracts/catalog/errors.json) lists every error with its HTTP status.

What a client does depends on the class:

| HTTP | Typical symbols | What the client does |
| --- | --- | --- |
| 400 | `VALIDATION_FAILED`, `AMOUNT_INVALID`, `AMOUNT_SCALE` | Correct the request. The same request fails again. |
| 401 | `UNAUTHENTICATED` | Sign in again, then repeat with the same key. |
| 403 | `FORBIDDEN`, `BRANCH_SCOPE`, `AUTHORITY_INSUFFICIENT`, `SELF_APPROVAL_FORBIDDEN` | Leave the work to somebody with the right role, branch or authority. |
| 404 | `ACCOUNT_NOT_FOUND`, `NOT_FOUND` | Check the number. |
| 409, 422 | `INSUFFICIENT_FUNDS`, `ACCOUNT_DORMANT`, `BUSINESS_DAY_CLOSED` | Show the reason. The request can succeed later when the state of the bank has changed. |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Look up the stored result before anything else. The key belongs to another request. |
| 429 | none, answer of the web container | Too many sign-ins. Wait. |
| 500 | `INTERNAL_ERROR`, `FAULT_INJECTED` | Nothing was committed. Repeat with the same key. |
| 500 | `BATCH_STEP_FAILED` | Remove the cause, then start the same batch again. It continues at the failed step. |
| 501 | `NATIVE_OPERATION_UNSUPPORTED` | The installed programs on the IBM i lack the operation. |
| 503 | `CONCURRENCY_EXHAUSTED`, `NATIVE_UNAVAILABLE` | Nothing was posted. Wait a moment and repeat with the same key. |
| 504 | `OUTCOME_UNKNOWN` | Follow the next section. |

The server itself repeats a command after a deadlock, up to the limit in the parameter `retry.maxAttempts`. `attempts` shows how
often it tried.

## When the outcome is unknown

A client does not know the outcome when no answer arrives, or when the server answers `OUTCOME_UNKNOWN` because it lost the
database or the IBM i while the work was on its way. The money may have moved. A client that treats this as a failure and sends
a new request can post twice.

1. Keep the key and the content of the request. Do not create a new key.
2. Look up the key. The lookup changes nothing.
3. When a result is there, it is the outcome. When there is none, repeat the unchanged request with the same key.

```sh
curl -s $API/requests/rent-2026-01-a -H "Authorization: Bearer $TELLER" | jq -c '[.status, .reference, .replayed]'
```

```json
["POSTED","NX40019",true]
```

Only the user who sent the request finds the result. Everybody else gets 404. The answer is also 404 for a request that was
rejected, failed or is still running. Step 3 is safe in all three cases: a repeated request waits for the first one that is
still running, and a stored result is never posted twice.

`intent.ts` in the [web application](../web/src/data/intent.ts) follows these steps.

## Approvals

Some operations always need a second person. Others need one when the amount is above the authority of the maker.
[operations.json](../contracts/catalog/operations.json) has the policy and the roles that may decide,
[limits.json](../contracts/catalog/limits.json) the authority. A reversal always needs one:

```sh
curl -s $API/commands/reversal -H "Authorization: Bearer $TELLER" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: rent-2026-01-a-undo' -d '{"reference":"NX40019","reason":"Wrong amount"}' | jq -c '[.status, .approvalId]'
```

```json
["PENDING_APPROVAL","AP1"]
```

The approval is a command with a key of its own:

```sh
curl -s $API/commands/approve -H "Authorization: Bearer $HEAD" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: approve-ap1' -d '{"approvalId":"AP1"}' | jq -c '[.status, .reference, .result]'
```

```json
["POSTED","NX40020",{"approvalStatus":"APPROVED"}]
```

The rules run a second time at this moment, with the state of the bank as it is now. If they refuse, the request stays pending.
Nobody decides on a request of their own, whatever the role:

```sh
curl -s $API/commands/transfer-internal -H "Authorization: Bearer $HEAD" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: large-transfer-1' \
  -d '{"fromAccountNo":"003410000001","toAccountNo":"001400000002","amount":"300000000"}' | jq -c '[.status, .approvalId]'
curl -s $API/commands/approve -H "Authorization: Bearer $HEAD" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: approve-ap2' -d '{"approvalId":"AP2"}' | jq -c '[.status, .error.symbol]'
```

```json
["PENDING_APPROVAL","AP2"]
["REJECTED","SELF_APPROVAL_FORBIDDEN"]
```

`POST /commands/reject` with a reason declines a request. Requests that are still pending at the end of the day expire.

## Queries and paging

Queries are `GET` requests. Lists return `items`, `page`, `size` and `total`. Pages start at 0. `size` is 20 by default and at
most 200; a larger value is refused, not cut.

```sh
curl -s "$API/journals?accountNo=001400000001&page=0&size=2" -H "Authorization: Bearer $TELLER" \
  | jq -c '{page, size, total, references: [.items[].reference]}'
```

```json
{"page":0,"size":2,"total":6,"references":["NX40020","NX40019"]}
```

New journals come first, so a page can shift while others work. A client that reads many pages filters by a business date that
is closed. Staff may read customers, accounts and journals of every branch, because a customer may visit any branch. `branch` is
a filter, not a wall.

A client ignores fields that it does not know. New ones may appear.

## Exports

The interface has no path for files. The web application builds CSV files in the browser from the same queries: statements,
reports, the general ledger and its snapshots. It reads further pages when a list is longer than the screen, writes amounts as
plain decimals, and puts an apostrophe before text that a spreadsheet would run as a formula.
[csv.ts](../web/src/lib/csv.ts) has the rules.

## Control of the sandbox

`/api/v1/sandbox` needs the role `ADMIN` and answers only when the server runs as a sandbox. It replaces all data with the seed,
arms fault points and returns the normalised state that the comparison of the engines uses. The next example makes one transfer
fail after its debit, and repeats it with the same key:

```sh
ADMIN=$(sign_in ADMIN01)
curl -s $API/sandbox/faults -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' \
  -d '{"point":"AFTER_DEBIT","remaining":1}' | jq -c .faults
for attempt in 1 2; do
  curl -s $API/commands/transfer-internal -H "Authorization: Bearer $TELLER" -H 'Content-Type: application/json' \
    -H 'Idempotency-Key: interrupted-1' \
    -d '{"fromAccountNo":"001400000001","toAccountNo":"001400000002","amount":"1000"}' | jq -c '[.status, .error.symbol, .replayed]'
done
```

```json
[{"point":"AFTER_DEBIT","remaining":1}]
["FAILED","FAULT_INJECTED",false]
["POSTED",null,false]
```

This removes everything that the examples posted:

```sh
curl -s $API/sandbox/reset -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' -d '{"seed":"core"}' | jq -c
```

```json
{"seed":"core","businessDate":"2026-01-30","dayState":"OPEN","lastReference":"NX40018"}
```

## Changing the interface

Nobody edits `nexus400.yaml`. It is built from `contracts/openapi/base.yaml`, the catalogues and the schemas:

```sh
npm ci --prefix tools/contracts
npm run build --prefix tools/contracts
npm run validate --prefix tools/contracts
npm ci --prefix web
npm run api:types --prefix web
```

The last command writes the types that the web application uses. The CI fails when one of the two files is out of date.
