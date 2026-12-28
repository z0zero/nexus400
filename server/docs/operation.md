# Running the reference engine

This page names what the server expects from its surroundings and which limits it does not remove. The native engine has its own
page: [native-mode.md](native-mode.md).

## Network

| Port | Default address | Content |
|---|---|---|
| 8080 | 127.0.0.1, `NEXUS_SERVER_ADDRESS` | REST interface, sign-in included |
| 8081 | 127.0.0.1, `NEXUS_MANAGEMENT_ADDRESS` | health, build details, metrics, without a sign-in |

The server speaks plain HTTP. Before the REST port is opened to a network it needs a reverse proxy that does three things:

- **TLS.** Passwords and session tokens travel in the request.
- **Buffering of requests.** The server reads a body on one of its 200 workers. A client that sends one byte every few seconds keeps
  its worker, and about 200 such clients stop the REST interface. No sign-in is needed for that. Virtual threads only move the
  limit: on Java 21 the server survived 210 of these clients with them and not 400. A client that sends nothing at all loses its
  worker after 10 seconds. The management port has workers of its own and stays reachable.
- **A limit of sign-in attempts.** The server does not count them. The contract has no answer for a blocked user, and the staff of the
  sandbox shares one published password anyway. Every refused attempt is logged with the address and, if the name exists, the user.

A body may have 256 KB for a command and 4 KB for a sign-in or a sandbox request. Forms and uploads are not read.

## Time limits

| Situation | Limit | Answer to a command |
|---|---|---|
| All 20 connections to the database are in use | 7 seconds | `CONCURRENCY_EXHAUSTED`, nothing was done, repeat with the same key |
| The database is not reachable | 7 seconds | `INTERNAL_ERROR` with the detail `The database is not reachable.`, nothing was done |
| Another transaction holds a lock | 10 seconds for each of up to three attempts | `CONCURRENCY_EXHAUSTED` |
| The connection breaks during a command | at once | `OUTCOME_UNKNOWN`, ask for the stored result or repeat with the same key |
| The database stops answering without closing the connection | 120 seconds, 5 more until the answer | `OUTCOME_UNKNOWN` |
| Shutdown | 20 seconds for running commands | the usual one |

The contract has no symbol for a PostgreSQL that is away. A query answers 500 with `INTERNAL_ERROR` in the first two situations, and
its detail says which one it is. A query whose connection breaks is asked once more on a new one, because it changes nothing. So the
first query after a restart of the database gets its answer. The pool looks for a database that was away every 5 seconds at the
latest. Whoever asks after its return waits at most that long.

## Database

- The login of the server owns the tables, because it also applies the migrations. The triggers that keep journals and the audit log
  append-only stop every ordinary statement, also one of the server itself. They do not stop somebody who has this login: an owner can
  disable a trigger. A bank that must rule this out gives the migrations a login of their own and the server one without ownership.
  The sandbox needs ownership for its reset.
- A database that holds the synthetic bank opens only with the profile `sandbox`. All of its staff share one password, which each
  start sets to `NEXUS_DEMO_PASSWORD`.

## Log

Every line is a JSON object in the Elastic Common Schema with the correlation id of the request. Commands are logged with operation,
status, user, reference and duration, never with their payload. Sign-ins, resets and fault points are logged with the user. A name that
does not exist is not repeated in the log, because it may be a password in the wrong field. `LOGGING_STRUCTURED_FORMAT_CONSOLE=` gives
plain text.
