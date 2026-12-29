# Security

Nexus400 is a sandbox. It holds invented data, runs on one machine and is not made for real money, real customers or an open network.
There has been no penetration test and no review by an outside party.

## Report a weakness

Do not open a public issue for a weakness that others could use.

- If the repository is hosted on GitHub and private reporting is switched on, use **Security, Report a vulnerability**. The report is
  then visible to the maintainers only.
- Otherwise ask the owner of the repository for a private way in a public issue that names no details.

There is no address in this file, because none has been set up. The owner adds one here before the project is published, or switches on
private reporting in the settings of the repository.

A useful report has the commit, the engine (simulation, Java server or IBM i), the steps, what happened and what you expected. Try it on
your own sandbox only. Synthetic data is enough. There is no reward and no promised time for an answer.

Only the latest state is maintained.

**These are known and need no report:** the published password of all staff, the lack of a limit for sign-ins on the REST port, plain HTTP
on the local ports, open health and metrics on the management port, the passwords in [.env.example](.env.example), and everything
that visitors can change in the simulation, which runs in their own browser. The complete list is in [limitations.md](docs/limitations.md#security).

## What is protected, and how

| Goal | Means | Where it holds |
| --- | --- | --- |
| Nobody posts without a right | every command checks user, role, branch, limits and authority on the server, no matter what the page shows | server, programs for IBM i |
| No one decides on their own request | the person who asked cannot approve | all engines |
| Books cannot be changed afterwards | journals and audit records refuse updates and deletions, corrections are new journals | server with PostgreSQL. On an IBM i as designed, never tried |
| Later changes of the audit trail are noticed | seals over the records, which a check can compute again | server, simulation |
| A stolen login of the server cannot rewrite history | the login owns nothing, may not change the schema and gets each right by name | PostgreSQL, see [ADR 0011](docs/adr/0011-server-without-ownership.md) |
| No request is posted twice | each command has a key, a repetition returns the stored result | all engines |
| The public demo sends nothing | the policy of the pages forbids every connection | static site, see [deployment.md](docs/deployment.md) |
| Passwords stay out of logs | payloads, tokens and passwords are not logged | server |

## What is not protected

- **The person at the simulation.** It runs in the browser of the visitor, who can change everything in it. Its roles are for trying out.
- **The machine.** Whoever may use Docker or read the files of the project controls the sandbox.
- **The network.** All ports listen on `127.0.0.1`. The REST port has neither TLS nor a limit for sign-ins nor protection against slow
  clients. Before you change its address, read [operation.md](server/docs/operation.md#network).
- **The administrator of the database**, who can switch off triggers and compute seals again. On an IBM i the same is true for a profile with
  `*ALLOBJ`.
- **An IBM i that is not yours.** The build creates profiles and authorization lists and needs far-reaching rights. Read
  [native-operations.md](docs/native-operations.md#1-before-you-start) first.

## Rules for data and secrets

- Never put real customer data, account numbers or passwords into the sandbox, a test, an issue or an evidence file.
- `.env` is ignored by Git. Do not commit it. The definition of the CI searches the history for secrets.
- Read evidence from a real IBM i before you publish it. It can name hosts, profiles and jobs.
