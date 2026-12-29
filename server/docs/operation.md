# Running the reference engine

This page names what the server expects from its surroundings and which limits it does not remove. The native engine has its own
page: [native-mode.md](native-mode.md).

## Network

| Port | Default address | Content |
|---|---|---|
| 8080 | 127.0.0.1, `NEXUS_SERVER_ADDRESS` | REST interface, sign-in included |
| 8081 | 127.0.0.1, `NEXUS_MANAGEMENT_ADDRESS` | health, build details, metrics, without a sign-in |

The server speaks plain HTTP. Before the REST port is opened to a network it needs a reverse proxy that does three things:

- **TLS.** Passwords and session tokens travel in the request. Whoever puts TLS in front of the server also sends
  `Strict-Transport-Security`, for example `max-age=31536000`, and redirects plain HTTP. Otherwise a browser that is given an `http://`
  address sends its first request unprotected. Neither the server nor `deploy/web/nginx.conf` sends the header. Both speak plain HTTP,
  where a browser has to ignore it, and the promise binds the whole domain, which only its owner can give.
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

| Role | Who signs in | Rights |
|---|---|---|
| `nexus400`, the owner | the command `migrate`, and whoever loads data from outside | owns schema, tables and functions |
| `nexus_engine` | nobody | exactly what the engine needs, granted by the migrations |
| `nexus400_server` | the running server | member of `nexus_engine` and nothing else |

`deploy/postgres/10-roles.sh` creates the roles and the database. The names of the owner and of the login are settings, the name
`nexus_engine` is fixed. The reasons are in [ADR 0011](../../docs/adr/0011-server-without-ownership.md).

The migrations are a step of their own. The server compares the schema with them when it starts and changes nothing. It ends with a
message that names the way out when

- a migration is missing: run `migrate`,
- the schema belongs to another version of the server, for example after going back to an older one: start that version,
- its login is no member of `nexus_engine` or may create temporary tables: an administrator runs `10-roles.sh`,
- its login has the rights of the owner: configure the other one.

```
export NEXUS_DB_HOST=localhost NEXUS_DB_NAME=nexus400
NEXUS_DB_OWNER=nexus400 NEXUS_DB_OWNER_PASSWORD=... java -jar nexus400-server.jar migrate
NEXUS_DB_USER=nexus400_server NEXUS_DB_PASSWORD=... java -jar nexus400-server.jar
```

For a sandbox both commands get `SPRING_PROFILES_ACTIVE=sandbox`. `compose.yaml` runs them as two services, and only the first one
knows the password of the owner.

- **What the login cannot do.** It changes no schema, truncates nothing, deletes nothing, and updates only the columns that the engine
  updates. It has no right to change journals, the audit log or its seals, so the append-only triggers are the second barrier and no
  longer the only one. `PrivilegesIT` compares the rights with a list and fails for a table that is not on it.
- **What remains.** The login posts journals and updates balances, because that is the work of the server. Whoever steals it can post
  balanced journals. The reconciliation finds a balance that no journal explains.
- **Invented batch runs.** The login inserts rows into `batch_run` and `batch_step`, so whoever steals it can also record runs that never
  took place. The bank believes a run that says `COMPLETED`. After an invented end of month it refuses the real one with
  `BATCH_ALREADY_COMPLETED` and opens the next day without the interest and fees of the month, and the reconciliation still passes.
  `PrivilegesIT` shows it. The log of the server, kept outside the database, has a line for every command `BATCH_RUN` and none for an
  invented run.
- **What the database checks itself.** A journal is only stored with all its lines and in balance, and no line can be added to it
  later. What a batch has completed stays completed. These checks do not depend on the settings of the session, on temporary tables
  or on when the caller has constraints checked. `LedgerGuardIT` and `PrivilegesIT` try it with the login of the server.
- **A sandbox.** `migrate` marks the database with the comment `Nexus400 sandbox`, unless it holds a bank that did not come from a
  sandbox. The two functions that replace the bank run with the rights of the owner and refuse a database without this mark.
- **Published password.** A database that holds the synthetic bank opens only with the profile `sandbox`. All of its staff share one
  password, which each start sets to `NEXUS_DEMO_PASSWORD`.

### Backup and restore

A dump holds the tables, triggers and rights inside the database. It does not hold the roles, the rights on the database itself and its
comment. So the role script comes first when a dump goes into a new database, on the same cluster or on another one:

```
pg_dump --username nexus400 --format custom nexus400 > nexus400.dump
NEXUS_DB_NAME=restored sh deploy/postgres/10-roles.sh
pg_restore --username nexus400 --dbname restored --exit-on-error nexus400.dump
```

The script needs the other settings with the names and passwords of the roles too, as in `compose.yaml`, and the rights of an
administrator. The owner restores, so that every object belongs to it. Without the script the server refuses the new database.

The mark of a sandbox is the comment. A restored sandbox does not have it, and a server with the profile `sandbox` refuses to start on
it. That is on purpose: the owner says for each database that it may be emptied.

```
psql --username nexus400 --dbname restored --command "comment on database restored is 'Nexus400 sandbox'"
```

### A database from before this separation

Its tables belong to `nexus400` already, so nothing changes hands. An administrator runs the script once, and the next `migrate` grants
the rights. With `compose.yaml`:

```
docker compose up --detach --wait database
docker compose exec database sh /docker-entrypoint-initdb.d/10-roles.sh
docker compose up --detach --wait
```

The script also sets both passwords, so it is the way to change them later. In an installation where the owner has another name, set
`NEXUS_DB_OWNER` to that name before.

## Metrics

`/actuator/prometheus` on the management port. Besides those of Java, Tomcat and the connection pool there are:

| Metric | Tags | Meaning |
|---|---|---|
| `nexus_commands_seconds` | `operation`, `status` | number and duration of answered commands, replays included |
| `nexus_command_outcomes_total` | `operation`, `outcome` | the same commands by the symbol of their error, or by their status when there is none |
| `nexus_command_retries_total` | `operation` | attempts after the first one, for example after a deadlock |
| `nexus_command_replays_total` | `operation` | answers that were the stored result of an earlier request |
| `nexus_reconciliations_total` | `result` | reconciliations on request: `PASS`, or `FAIL` when a check found a difference |
| `nexus_batch_steps_seconds` | `kind`, `step`, `outcome` | attempts to run a batch step with their duration: `COMPLETED`, `FAILED`, or `REFUSED` by the precheck |

All tag values come from the catalogues of the contract, never from a request, so the number of series has a limit. A command without a
valid session reaches no engine and is not counted here. The duration of commands is also counted in ten buckets from 10 ms to 10 s,
so a dashboard can show the slowest ones. Alerts, a dashboard and one failed command followed from end to end are in
[observability](../../docs/observability.md).

## Log

Every line is a JSON object in the Elastic Common Schema with the correlation id of the request. Commands are logged with operation,
status, user, reference and duration, never with their payload. Sign-ins, resets and fault points are logged with the user. A name that
does not exist is not repeated in the log, because it may be a password in the wrong field. `LOGGING_STRUCTURED_FORMAT_CONSOLE=` gives
plain text.
