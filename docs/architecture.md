# Architecture

Nexus400 is a sandbox of a core banking system. The same banking rules exist three times: as RPG programs for IBM i, as a Java
service on PostgreSQL, and as TypeScript in the browser. One written contract binds all three. The project shows what it takes to
move such a system between platforms and to prove that it still does the same.

The programs for IBM i have never run on an IBM i. Every statement about them in this document describes source code.
[evidence.md](evidence.md) says for each requirement what has been checked and where.

## The parts

```mermaid
flowchart TB
    staff["Staff in a browser"]
    green["Staff at a 5250 terminal"]

    subgraph browser["Browser"]
        pages["Web pages"]
        simulation["Simulation engine<br/>TypeScript"]
    end

    subgraph server["Java server"]
        rest["REST interface<br/>sign-in, queries"]
        reference["Reference engine<br/>Java"]
        adapter["Native adapter<br/>JTOpen"]
    end

    postgres[("PostgreSQL")]

    subgraph ibmi["IBM i"]
        screens["5250 programs"]
        gate["Command gate NXCMD<br/>RPG service programs"]
        db2[("Db2 for i")]
    end

    staff --> pages
    pages -->|"static build"| simulation
    pages -->|"server build"| rest
    rest -->|"either"| reference --> postgres
    rest -->|"or"| adapter --> gate --> db2
    green --> screens --> gate
```

| Engine | Language and data | Purpose | Name in every answer |
| --- | --- | --- | --- |
| Native | Free-form RPG and SQLRPGLE on Db2 for i | The banking system on its original platform | `NATIVE` |
| Reference | Java 21 and Spring Boot on PostgreSQL 17 | The modernised system, and the way to run everything without an IBM i | `REFERENCE` |
| Simulation | TypeScript in the page | A demo that needs no server and no sign-in | `SIMULATION` |

The server runs either the reference engine or the native adapter, never both. The setting `NEXUS_ENGINE` decides when it
starts.

## One contract

[contracts/SPEC.md](../contracts/SPEC.md) describes the behaviour, the JSON catalogues beside it hold the values, and 68 scenarios
say what has to come out. The engines share no code. If one had been derived from another, a wrong rule would be wrong
everywhere and a comparison would prove nothing.

```mermaid
flowchart LR
    contract["SPEC.md, catalogues<br/>and 68 scenarios"]
    contract --> oracle["Oracle<br/>Python"] --> expected["Expected<br/>documents"]
    contract --> engines["Three engines<br/>RPG, Java, TypeScript"] --> actual["Actual<br/>documents"]
    expected --> compare{"Equal?"}
    actual --> compare
```

A fourth program, the oracle in [tools/oracle](../tools/oracle), calculates the expected document of every scenario. No engine
uses it. Each engine is compared with these documents: outcomes, journals, balances, general ledger, open items and business date
have to be equal, character for character. [The parity tool](../tools/parity/README.md) does this, and
[ADR 0001](adr/0001-one-contract-independent-engines.md) gives the reasons.

## The life of a command

Every change is a command: an operation, a user, a channel, a request key and a payload. The steps are the same in every engine.

```mermaid
sequenceDiagram
    participant C as Client
    participant I as Intake
    participant T as Transaction
    participant D as Database
    C->>I: Command with request key
    I->>I: 1 Permission, 2 key, 3 channel and payload
    I->>T: Begin
    T->>D: Lock the request key
    T->>D: 4 Has this key a stored result?
    alt yes
        D-->>C: Stored result, marked as replay
    else no
        T->>D: 5 Hold the business day open
        T->>D: 6 Lock accounts in one order, check the rules
        T->>T: 7 Does a second person have to decide?
        T->>D: 8 Journal, balances, limits, result, audit record
        T->>D: Commit everything together
        D-->>C: Result
    end
    Note over T,D: A refusal rolls back. Its audit record has a transaction of its own.
    Note over T,D: A deadlock rolls back and starts again, a limited number of times.
```

When step 7 finds that a second person has to decide, the transaction stores the request instead of a posting. The approval is a
command of its own. It repeats steps 5 and 6 with the current state of the bank and then posts.

### Transaction boundary in each engine

| | Reference | Native | Simulation |
| --- | --- | --- | --- |
| Entry | `ReferenceEngine.execute` | Program `NXCMD`, called by procedure `NX_COMMAND` or a 5250 program | `pipeline.ts` |
| Boundary | One database transaction in `CommandTransaction` | One commitment definition in activation group `NXAG` | One synchronous call. `unit-of-work.ts` keeps the way back for every change. |
| Order for one key | Advisory lock | Row lock in `REQUEST_LOCK` | Not needed, one call at a time |
| Accounts | Row locks in ascending order | Row locks in ascending order | Not needed |
| After a deadlock | `TransactionRetry` starts again | `NXCMD` starts again | Cannot happen |
| Lost connection | `OUTCOME_UNKNOWN` | `OUTCOME_UNKNOWN` from the adapter | Not applicable |
| Last guard | Triggers and constraints | Triggers and constraints | Checks before the change is kept |

The rules behind the table are in the records on [request keys](adr/0003-commands-with-request-keys.md), the
[command gate](adr/0004-rpg-behind-one-gate.md) and the [order of locks](adr/0007-lock-order-and-bounded-retry.md).

### Payments that leave the bank

The bank cannot hold a transaction open while it waits for a payment rail. An outgoing payment therefore has two transactions with
the call between them:

```mermaid
flowchart LR
    first["First transaction<br/>debit the customer,<br/>order is SENT"] --> ask["Call the rail<br/>no lock is held"]
    ask -->|"accepted"| settled["Second transaction<br/>settle the order"]
    ask -->|"rejected"| back["Second transaction<br/>return amount and fee"]
    ask -->|"no answer"| doubt["Order is IN_DOUBT<br/>staff decide, with approval"]
```

If the server stops after the first transaction, the order stays `SENT`. The next end of day turns it into `IN_DOUBT`, so that it
cannot be forgotten. The rails are synthetic adapters and reach no real network.

## Batch and restart

Start of day, end of day, end of month and end of year are commands too, but each consists of steps.
[SPEC.md, section 8](../contracts/SPEC.md#8-business-dates-and-batch) lists them.

```mermaid
stateDiagram-v2
    [*] --> RUNNING: first start
    RUNNING --> COMPLETED: every step has committed
    RUNNING --> FAILED: a step fails
    FAILED --> RUNNING: same batch again, continues at the failed step
    RUNNING --> RUNNING: same batch again after the process died
    COMPLETED --> [*]
```

- **One batch at a time.** A lock is held for the whole run. The database or the operating system releases it when the process
  dies, so nobody has to clean up.
- **A step commits its effect together with its own record.** A restart skips completed steps. Within a step, a marker such as
  "interest of this account for this date" prevents a second posting.
- **The business day is the switch.** The end of day first waits for postings that are under way and then closes the day. No posting
  can slip in behind it. Only the start of the next day opens the bank again.

Why the steps commit one by one: an end of day changes every account. One transaction would hold its locks for the whole run, and a
failure in the last step would throw away the work of all others. The price is that the bank passes through states that no single
command produces. The day is closed during that time, and the books balance after each step, because a step posts whole journals.

In PostgreSQL the lock belongs to an outer transaction of the command, while the steps commit in transactions of their own. A server
that was only thought to be dead cannot go on after another one has taken over its run, because every step compares the attempt count
first. On IBM i the lock is an exclusive one on the data area `NXBCHRUN`, and the module `NXBCTL` commits each step.

## Reads

Queries never go through the engine. The server reads 30 views that both databases define with the same columns, so there is one
query layer for both modes. [schema.md](schema.md#views-as-the-shared-surface) describes them,
[ADR 0005](adr/0005-shared-read-views.md) the reasons. The simulation answers the same queries from its own state.

[api.md](api.md) explains the interface for clients.

## Security and roles

| Barrier | What it does |
| --- | --- |
| Sign-in | A password gives a signed token with user, role and branch, valid for eight hours by default. Paths are closed unless a rule opens them. |
| Permission | The engine checks the permission of the role for every command, the server for every query. What the pages hide is a convenience, not a protection. |
| Branch and amount | Staff of a branch act for their branch where the contract says so. An amount above the authority of the role needs approval. |
| Second person | Maker and checker are never the same user. The database refuses it as well. |
| Rights in the database | The server cannot change or delete a posted journal or an audit record. [schema.md](schema.md#what-protects-the-books) has the details, [ADR 0011](adr/0011-server-without-ownership.md) the reasons. |
| Audit | Every outcome of a command leaves a record, refusals included. The end of day seals the records with a chain of digests. |

Some barriers are missing. The server speaks plain HTTP and does not count failed sign-ins, so a proxy has to add TLS and a
limit. All staff of the sandbox share one published password. There is no password change, no second factor and no
administration of users. On an IBM i the user of a 5250 session comes from the signed-on profile. The simulation has roles to
try out, but a page that runs in the visitor's browser protects nothing.

[operation.md](../server/docs/operation.md) describes network, database roles and limits, [deployment.md](deployment.md) how the parts
are put together. [SECURITY.md](../SECURITY.md) says how to report a problem.

## Keeping the modes apart

Three engines with the same pages can be confused easily. Four rules prevent it:

1. **Every answer names its engine**, in the header `X-Nexus-Execution-Mode` and in the body of a command. The page shows it
   all the time.
2. **No engine stands in for another.** When the IBM i does not answer, the native mode returns an error. A server in native mode does
   not even open a connection to PostgreSQL.
3. **The build decides between simulation and server.** A page cannot switch while it runs.
4. **Evidence has a class.** The tool that ran the engine writes it into the file, and the parity page shows every class in a column
   of its own.

| Class | What produced the evidence | What it says about IBM i |
| --- | --- | --- |
| `ORACLE` | The independent calculation | Nothing |
| `SIMULATION` | The engine in the browser | Nothing |
| `REFERENCE` | Java and PostgreSQL | Nothing |
| `INTERPRETED_STAND_IN` | The RPG source, read by an interpreter of this project, on PostgreSQL | The rules as written in the source give the expected results. Compiler, Db2, locks, commitment control and screens are untested. |
| `NATIVE` | A run on an IBM i | The real thing. There is none yet. |

[ADR 0002](adr/0002-evidence-never-crosses-modes.md) has the decision, [tools/evidence](../tools/evidence/README.md) describes the
files. `node tools/evidence/index.mjs --check` fails when a file was changed after it was indexed or contradicts itself.

## Observability

The server writes one JSON object per log line, offers metrics for Prometheus and answers health checks on a port of its own. A
correlation id connects a request with its log lines, its audit record and its journal. [observability.md](observability.md)
follows one failed command through all of them and lists the alerts.

On IBM i, `NXDIAG` prints jobs, locks, batch runs and the job log. The [native README](../native/ibmi/README.md) describes it.

## Where to find what

| Question | Place |
| --- | --- |
| What must an engine do? | [contracts/SPEC.md](../contracts/SPEC.md) |
| Reference: order of the checks | `reference/engine/CommandIntake`, `CommandTransaction` |
| Reference: rules of one operation | The `...Handler` classes in `reference/cash`, `transfer`, `loan`, `deposit`, `fx` and so on |
| Reference: posting | `reference/ledger/LedgerPoster`, `JournalDraft`, `JournalStore` |
| Reference: calculations without a database | `rules` |
| Reference: batch | `reference/batch/BatchRunner`, steps beside the product they belong to |
| Server: REST and sign-in | `api`, `api/security` |
| Server: queries | `query` |
| Server: connection to IBM i | `nativeibmi` |
| Native: gate | [nxcmd.pgm.sqlrpgle](../native/ibmi/qrpglesrc/nxcmd.pgm.sqlrpgle) |
| Native: context, locks, journal | `qrpglesrc/core` |
| Native: operations, calculations, batch, screens | `qrpglesrc/ops`, `rules`, `batch`, `screen` |
| Simulation: order of the checks | [pipeline.ts](../web/src/engine/pipeline.ts) |
| Simulation: operations and batch | `web/src/engine/handlers`, `web/src/engine/batch` |
| Pages | `web/src/pages`, one directory each |
| Choice of the engine in the page | [create-client.ts](../web/src/data/create-client.ts) |

Java packages are below [server/src/main/java/io/nexus400](../server/src/main/java/io/nexus400), RPG sources below
[native/ibmi](../native/ibmi). `ArchitectureTest` fails when a Java package uses one that it should not know, for example an engine
the REST layer, or the reference engine the native adapter.

The rule explorer in the web application goes the other way: it starts from a rule and shows the code for it in RPG, Java and
TypeScript. [tools/rules](../tools/rules/README.md) builds it.

## Decisions

[docs/adr](adr/README.md) lists the decisions that shaped more than one part, each with its reasons and its price.
