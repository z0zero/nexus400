# Native mode: the server in front of an IBM i

**Status: NATIVE VERIFICATION PENDING.** No IBM i was available. Everything below was tested with stand-ins for JDBC and with
PostgreSQL in the place of Db2 for i. That shows how the server behaves. It does not show that an IBM i accepts the calls.

With `NEXUS_ENGINE=native` the server posts nothing itself. It sends every command to procedure `NX_COMMAND`, which runs RPG
program `NXCMD`, and reads through the views of `contracts/read-views.json` on Db2 for i. It opens no PostgreSQL connection. When
the IBM i is away, commands and queries answer 503 `NATIVE_UNAVAILABLE`. No other engine takes over.

Every answer has header `X-Nexus-Execution-Mode: NATIVE`. Command results have the same in `executionMode`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `NEXUS_ENGINE` | `reference` | `native` for this mode |
| `NEXUS_NATIVE_HOST` | | Host name of the IBM i |
| `NEXUS_NATIVE_USER` | | Runtime profile, `NXRUN` in the native build |
| `NEXUS_NATIVE_PASSWORD_FILE` | | File that holds only the password |
| `NEXUS_NATIVE_PASSWORD` | | The password itself. Set either this or the file. |
| `NEXUS_NATIVE_SCHEMA` | `NXDATA` | Schema of views and procedures |
| `NEXUS_NATIVE_SECURE` | `true` | TLS. The server warns at startup when it is off. |

These are properties below `nexus.native`. Set them on the command line or as variables, for example
`NEXUS_NATIVE_COMMANDTIMEOUT=90s`:

| Property | Default | Meaning |
| --- | --- | --- |
| `connect-timeout` | `10s` | Longest wait for a connection, new or from the pool. Also the read timeout of the health probe. |
| `query-timeout` | `30s` | Longest silence of the IBM i during a query |
| `command-timeout` | `60s` | Longest silence during a command. After it the outcome is unknown. |
| `batch-timeout` | `30m` | The same for `BATCH_RUN`, which answers when all steps are done |
| `maximum-pool-size` | `20` | Connections. Each one is a job on the IBM i. |
| `health-interval` | `5s` | How long the answer of a probe is used |

The server starts without a complete configuration, logs which variables are missing and stays down in health. An unreadable
password file or an invalid object name stops the start. Host, profile and password never appear in log lines of this adapter.

### TLS

The driver (JTOpen 21.0.7) ignores its own `tls truststore` property on data sources, so only the trust store of the Java process
counts. It also does not compare the host name with the certificate. With the default trust store, any certificate of any public
authority would do. Give the process a store with nothing but the authority that signed the certificate of the IBM i:

```
keytool -importcert -noprompt -alias ibmi-ca -file ibmi-ca.pem -keystore ibmi-trust.p12 -storetype PKCS12 -storepass changeit
java -Djavax.net.ssl.trustStore=ibmi-trust.p12 -Djavax.net.ssl.trustStorePassword=changeit -jar nexus400-server.jar
```

The store holds no secret. In a container, pass both options in `JAVA_TOOL_OPTIONS`.

Open these ports of the host servers to the server: 449 (port mapper), 9476 (sign-on), 9471 (database), and 9475 (remote command)
if the sandbox reset is used. Without TLS they are 449, 8476, 8471 and 8475.

## When a command gets no answer

The server sends a command once and never repeats it.

- **Not sent.** The detail starts with "The command was not sent." Nothing happened on the IBM i.
- **Unknown outcome.** The connection ended or the time ran out after the call was sent, or the answer cannot be read. The program
  commits on its own, so the command may have posted. The result is `FAILED` with `OUTCOME_UNKNOWN` and keeps the
  request key.

After an unknown outcome the client asks `GET /api/v1/requests/{requestKey}`. If that answers 404, it repeats the command with the
same key. That is safe while the first one still runs: the second waits for it and then returns its result.

## Health and diagnostics

Component `ibmi` of `/actuator/health` calls `NX_PING`, a round trip through RPG and Db2. The first probe that reaches a build also
compares names and columns of all views with the contract. The status is visible to everybody who reaches the management port, state
and reason only with a bearer token of the REST interface. `GET /api/v1/system/info` shows both below `native`, and the log has them
at startup.

| State | Meaning |
| --- | --- |
| `NOT_CONFIGURED` | Host, profile or password is missing. The reason names the variables. |
| `UNREACHABLE` | No connection: host unknown, refused, no answer, certificate, TLS |
| `INCOMPLETE` | The IBM i answers, but something is wrong: sign-on refused, procedure or view missing, no authority, another version, no business day, or operations that the installed build lacks |
| `AVAILABLE` | Build identifier, system level, business date and day state are shown |

The component is up only in state `AVAILABLE`. `NX_PING` does not list the operations of a build. The server learns that one is
missing when `NXCMD` answers `NATIVE_OPERATION_UNSUPPORTED`, and forgets it when another build answers. Such a build is
`INCOMPLETE`, but the server still sends it the other operations.

A refused password is not tried again until the server is restarted. The IBM i disables a profile after a few refused sign-ons.

For each command the log has operation, correlation identifier, the job on the IBM i and the status:

```
NX_COMMAND TRANSFER_INTERNAL correlation 7f0c… was answered by job 123456/QUSER/QZDASSINIT with POSTED
```

A failure adds SQLSTATE, SQLCODE and message identifier, never the message text, because Db2 puts values into some texts. To see
the job log: `DSPJOBLOG JOB(123456/QUSER/QZDASSINIT)`.

## Limits of the read side

- Db2 for i has no snapshot over several statements. Each statement sees only committed rows and does not wait for postings
  (`read committed`, currently committed). A list and its total are two statements, so they can differ by what was posted between
  them.
- Codes and identifiers sort in the order of the job's CCSID. In EBCDIC, letters come before digits. A list ordered by a column
  that mixes both can therefore have another order than on PostgreSQL. Amounts, dates and numbers do not depend on it.
- Timestamps are bank local time without a zone. Run the Java process in UTC, as the image does, or in another zone without
  daylight saving. Otherwise the driver shifts times that do not exist in the zone of the process.

## Sandbox reset

`POST /api/v1/sandbox/reset` exists in native mode only when all of this is true:

- Profile `sandbox` is active.
- `NEXUS_NATIVE_RESET_ENABLED=true`.
- The native build was made with synthetic data. `NXRESET` refuses any other.

It deletes everything in the schema.

| Variable | Default | Meaning |
| --- | --- | --- |
| `NEXUS_NATIVE_RESET_ENABLED` | `false` | Allows the reset |
| `NEXUS_NATIVE_RESET_USER` | | Profile that runs `NXRESET` and changes `NXFAULT` |
| `NEXUS_NATIVE_RESET_PASSWORD_FILE` or `NEXUS_NATIVE_RESET_PASSWORD` | | Its password |
| `NEXUS_NATIVE_RESET_SOURCE_ROOT` | | Directory `native/ibmi` in the IFS, for example `/home/nexus/nexus400/native/ibmi` |
| `NEXUS_NATIVE_PROGRAM_LIBRARY` | `NEXUS400` | Library of `NXRESET` and `NXFAULT` |

The server deletes no row itself. It calls CL program `NXRESET` through the remote command server and hands over the business day of
`seedOverrides`, or blanks for the day of the seed. Then it checks business day and last journal number. A day that is not a business
day or lies before 2026-01-02 is refused with `VALIDATION_FAILED` before the program is called, as in reference mode. A build whose
`NXRESET` does not know the parameter opens the day of the seed, and the reset answers `NATIVE_UNAVAILABLE`. `NXRESET` needs the ledger tables exclusively and changes nothing when another job has them
open. The server gives back its idle connections first and tries up to five times, two seconds apart. End 5250 sessions and other
JDBC clients before a reset.

`NXRUN` must not be able to do any of this, so the reset has a profile of its own. `NXRESET` runs with the authority of its caller
and disables triggers, which takes the rights of the owner. On a sandbox partition only:

```
CRTUSRPRF USRPRF(NXRST) PASSWORD(...) GRPPRF(NXOWNER) SPCAUT(*NONE) INLMNU(*SIGNOFF)
```

The profile also needs `*RX` on the directories of the sources and `*R` on the files, because IFS access ignores group ownership
of the libraries. Do not set `LMTCPB(*YES)`: the server changes `NXFAULT` with command `CHGDTAARA`. Delete the profile when the
runs are done.

One difference from the reference engine: `NXFAULT` holds one fault point and no counter. `remaining` can be 1 or 0, and an armed
point stays armed for every command until it is set to 0 or the data is reset.

## Parity run on an IBM i

This runs all scenarios of `contracts/fixtures/scenarios` against the RPG programs and compares the results with the expected
documents.

1. Build and check the native side as `native/ibmi/README.md` describes: `spike`, `build`, `auth`, the rule test. Use the commit
   whose server you run. Libraries that were built from another commit need `clean` first, because `build` keeps existing rows.
2. Create the reset profile above. End all other users of the schema.
3. Build the server: `cd server && mvn -B package -DskipTests`.
4. Set the variables. Passwords come from files that only you can read.

   ```
   export NEXUS_NATIVE_HOST=ibmi.example.com
   export NEXUS_NATIVE_USER=NXRUN
   export NEXUS_NATIVE_PASSWORD_FILE=$HOME/.nexus400/nxrun
   export NEXUS_NATIVE_RESET_ENABLED=true
   export NEXUS_NATIVE_RESET_USER=NXRST
   export NEXUS_NATIVE_RESET_PASSWORD_FILE=$HOME/.nexus400/nxrst
   export NEXUS_NATIVE_RESET_SOURCE_ROOT=/home/nexus/nexus400/native/ibmi
   ```

5. Run it in directory `server`, with a new directory for the evidence:

   ```
   OUT=../evidence/native/$(date -u +%Y%m%dT%H%M%SZ)/parity
   mkdir -p "$OUT"
   git rev-parse HEAD > "$OUT/commit.txt"
   java -Djavax.net.ssl.trustStore=ibmi-trust.p12 -Djavax.net.ssl.trustStorePassword=changeit \
        -jar target/nexus400-server.jar --spring.profiles.active=sandbox --nexus.engine=native \
        --server.port=0 --management.server.port=0 --nexus.native.maximum-pool-size=32 \
        --nexus.parity.output-dir="$OUT" > "$OUT/server.log" 2>&1
   echo "exit code $?" | tee "$OUT/exit-code.txt"
   ```

6. Read `summary.json`. It has provenance `NATIVE`, the build identifier from `NX_PING` as version, and a verdict for each scenario.
   The other files are the normalised documents. Publish them unedited, after you have read `server.log` for names of hosts and
   jobs.

The web application shows a run only when `evidence/parity/native.json` names it. From the top directory
`node tools/parity/run.mjs native --beside evidence/native/<UTC time>` does step 5 and writes that file. For a run that was made
by hand, `--from evidence/native/<UTC time>/parity` reads its documents. `tools/parity/README.md` has the remaining steps.

| Exit code | Meaning |
| --- | --- |
| 0 | All scenarios match |
| 1 | At least one differs, or the run stopped with an error |
| 2 | None differs, but some are pending |

`PENDING` means that nothing was compared, because the IBM i went away or lacks an operation or a sandbox program. It is not a match,
and a summary that contains only pending scenarios is no evidence for the native engine, whatever its provenance says. With a complete
build none of the 70 scenarios has a reason to stay pending: `NXRESET` opens the business day that 18 of them start on.

## What was tested without an IBM i

| Tests | What they show |
| --- | --- |
| `CommandProcedureStandInTest`, `HealthProbeStandInTest` | Order, types and nulls of all parameters. When the native sources are in the checkout, also that the procedures declare the same. |
| `NativeEngineStandInTest`, `EnvelopeReaderTest`, `NativeFailureTest` | Results, unknown outcomes, refused envelopes and reasons. The envelopes were written by hand from the contract. |
| `NativeConnectionsTest`, `RemoteSandboxProgramsTest` | Driver and pool settings. JTOpen itself, as far as an unknown host and a refused connection. |
| `NativeAdapterOnPostgresStandInIT` | The adapter over a real driver: a timeout and a lost connection during a call, an exhausted pool, reads over the shared views |
| `Db2ReservedWordsTest` | No alias or column is a reserved word of Db2 for i 7.5 |
| `NativeModeIT` | The server without an IBM i: health, 503 answers, no foreign engine |

Not tested: sign-on, TLS, authority, CCSID conversion, CLOB parameters, locks, timing and the SQL of the queries on Db2 for i, and
any call of `NX_COMMAND`, `NX_PING` or `NXRESET`.
