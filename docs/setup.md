# Setup

Everything runs on one machine. All ports listen on `127.0.0.1`, and all data is synthetic. Commands start in the root of the
repository unless they begin with `cd`.

- [What you need](#what-you-need)
- [Pages with the simulation](#pages-with-the-simulation)
- [Server with Docker Compose](#server-with-docker-compose)
- [Server without Compose](#server-without-compose)
- [Start again with fresh data](#start-again-with-fresh-data)
- [Larger banks](#larger-banks)
- [Tests](#tests)
- [Ports and settings](#ports-and-settings)
- [Clean up](#clean-up)

An IBM i needs its own steps: [native-operations.md](native-operations.md). If something fails, see
[troubleshooting.md](troubleshooting.md).

## What you need

| For | Program | Version | Used here |
| --- | --- | --- | --- |
| Pages, to look at them and to build them | Node.js with npm | 22.12 or later | 22.12 and 22.24 |
| Tests of the pages, all tools | Node.js with npm | 22.22.2 or later, with version 24 from 24.15 on | 22.22.2 and 22.24 |
| Server with its database | Docker Engine with the Compose plugin | 25 or later, because the health checks use `start_interval` | 29.10 with Compose 5.8 |
| Server without Compose, and its tests | Java and Maven | Java 21 | Java 21.0.13, Maven 3.9.11 |
| Oracle, data generator, evidence | Python, no packages | 3.11 or later | 3.13 |
| Server without Compose | PostgreSQL | 17 | 17.12 |
| RPG interpreter | programs of PostgreSQL, no running server | 16 or later | 16 |
| Browser tests | Chromium of Playwright | the one that `npx playwright install chromium` fetches | 159 |

You need only the rows for the parts that you use. The simulation needs Node.js alone, and the server needs Docker alone.

With an older Node.js than the tests need, `npm ci` warns with `EBADENGINE` about packages that only the tests use, and the pages start all
the same. With 22.12 the tests of the pages end with `Cannot read properties of undefined`, and the evidence tools with
`ERR_UNKNOWN_FILE_EXTENSION`.

### Linux

All commands of this page ran on Ubuntu 24.04. Your user must be allowed to use Docker. On most distributions that means membership in
the group `docker`, which is as powerful as root.

### macOS

Not tried. Docker Desktop, Node.js, Python 3.11 and a JDK 21 should be enough for everything except `tools/native-check.sh`, which also
needs the programs of PostgreSQL. Set `RPGRUN_PG_BIN` to their folder when they are not found.

### Windows

Not tried. Use WSL 2 with a current Ubuntu, and Docker Desktop with its WSL integration switched on. Clone the repository inside the
Linux file system, for example below `~`, and not below `/mnt/c`: file access is slower there, and Windows programs may change line
endings and rights. Then follow the steps for Linux in the WSL shell. A browser on Windows reaches the ports as `localhost`.

## Pages with the simulation

```
npm ci --prefix web
npm run dev --prefix web
```

Open http://localhost:4300. There is no sign-in, choose at the top of the page who you are. The bank lives in the tab: it survives a
reload and is gone when the tab is closed. **Settings, Reset sandbox data** starts it again.

To see the built site as a visitor of a public host would get it, use `npm run build:site --prefix web` and
`npm run preview:site --prefix web`, then open http://localhost:4500. [deployment.md](deployment.md) explains it.

## Server with Docker Compose

```
docker compose up --build --wait
```

The first run downloads the base images and all libraries. When the command returns, the pages are at http://localhost:8088. Sign in as
one of the staff, for example `TELLER01` (teller), `HEADTLR01` (head teller), `BRMGR01` (branch manager), `OPER01` (batch operator),
`AUDITOR01` (auditor) or `ADMIN01` (administrator). They share the password `nexus400-sandbox`. [api.md](api.md) lists the roles and the
REST interface.

| Service | Purpose |
| --- | --- |
| `database` | PostgreSQL 17, with a volume for its data |
| `migrate` | creates or updates the tables as their owner, then ends |
| `server` | the Java server, signed in with a login that cannot change the tables |
| `web` | nginx with the pages. It passes `/api` on to the server and limits the attempts to sign in |

`docker compose stop` keeps the data, `docker compose up --detach --wait` continues with it. After a change of the sources run the
command with `--build` again.

To work on the pages against this server, run `VITE_NEXUS_MODE=reference npm run dev --prefix web`. For metrics, a dashboard and
alerts see [observability.md](observability.md#metrics-dashboard-and-alerts).

## Server without Compose

You need Java 21, Maven and a PostgreSQL 17 of which you are the administrator. Take one that holds nothing else, because roles belong
to the whole installation.

Three roles share the work. `nexus400` owns the tables and applies the migrations. `nexus400_server` is the login of the running
server. It belongs to the group `nexus_engine`, which may do what the engine needs and nothing more. The reasons are in
[ADR 0011](adr/0011-server-without-ownership.md).

Set the connection and the passwords, then create the roles and the database. The script needs `psql`.

```
export NEXUS_DB_HOST=localhost NEXUS_DB_PORT=5432 NEXUS_DB_NAME=nexus400
export NEXUS_DB_OWNER=nexus400 NEXUS_DB_OWNER_PASSWORD=choose-one
export NEXUS_DB_USER=nexus400_server NEXUS_DB_PASSWORD=choose-another
PGHOST=$NEXUS_DB_HOST PGPORT=$NEXUS_DB_PORT PGPASSWORD=password-of-postgres sh deploy/postgres/10-roles.sh
```

It signs in as `postgres`. Another administrator is named in `POSTGRES_USER`. Then build the server, create the tables and start it:

```
mvn -f server/pom.xml package -DskipTests
export SPRING_PROFILES_ACTIVE=sandbox
java -jar server/target/nexus400-server.jar migrate
java -jar server/target/nexus400-server.jar
```

`curl http://127.0.0.1:8081/actuator/health/readiness` answers `UP` when the server is ready. The profile `sandbox` loads the synthetic
bank at the first start and lets its staff sign in. Set it for both commands or for none.
[operation.md](../server/docs/operation.md) has the limits, the backup and what else the server expects.

## Start again with fresh data

| Where | How |
| --- | --- |
| In the pages | **Settings, Reset sandbox data**. On the server it needs `ADMIN01` |
| Through the REST interface | [api.md](api.md#control-of-the-sandbox) |
| Compose, everything | `docker compose down --volumes`, then start again |

A reset returns to the business date 30 January 2026 with a few customers and accounts. It deletes everything posted since.

## Larger banks

The fresh bank is small. [tools/datagen](../tools/datagen/README.md) writes larger ones with four months of history, checks them and
loads them into PostgreSQL. This replaces the bank in the running sandbox. The server has to be stopped while it happens:

```
cd tools/datagen
python3 generate.py demo
python3 verify.py out/demo
docker compose stop server web
PGPASSWORD=nexus400-local-owner python3 load_postgres.py out/demo --database nexus400 --host 127.0.0.1 --port 15432 --username nexus400 --replace
docker compose up --detach --wait
```

The password is the one of the owner, `NEXUS_DB_OWNER_PASSWORD` in [.env.example](../.env.example). Without a local `psql` add
`--psql "docker compose exec --no-TTY --env PGPASSWORD=nexus400-local-owner database psql"`.

The cost, as measured on one machine with 4 processors while the database ran in a container:

<!-- data: written by tools/docs/data-cost.mjs -->

|  | `demo` | `small` | `medium` | `large` | `stress` |
| --- | ---: | ---: | ---: | ---: | ---: |
| Customers | 100 | 1,000 | 10,000 | 100,000 | 20,000 |
| Accounts | 150 | 1,500 | 15,000 | 150,000 | 30,000 |
| Financial transactions | 1,000 | 10,000 | 100,000 | 1,000,000 | 300,000 |
| Generate the files | 0.2 s | 0.7 s | 5.4 s | 69.3 s | 14.1 s |
| Size of the files | 1.7 MB | 9.2 MB | 83 MB | 830 MB | 203 MB |
| Verify the files | 0.2 s | 1.0 s | 9.7 s | 101.4 s | 23.2 s |
| Load into PostgreSQL | 1.9 s | 9.6 s | 83.2 s | 1,020.2 s | 220.8 s |
| Size of the database | 16 MB | 38 MB | 243 MB | 2,209 MB | 571 MB |
| Peak memory of the database | 115 MiB | 189 MiB | 866 MiB | 2,048 MiB | 1,881 MiB |
| Recorded | 2026-12-29, commit `57ceaf8` | 2026-12-29, commit `57ceaf8` | 2026-12-29, commit `57ceaf8` | 2026-12-29, commit `57ceaf8` | 2026-12-29, commit `57ceaf8` |

<!-- end of data -->

The files are [evidence/data](../evidence/data), one per profile. Loading takes longest because every trigger and constraint stays on.

| Profile | What is different |
| --- | --- |
| `medium` | needs `--allow-large` to load, like everything above 10,000 transactions |
| `large` | 1,000,000 transactions. Needs `--yes` to generate and `--allow-large` to load, about 17 minutes of patience and 4 GB of disk |
| `stress` | any size, for example `python3 generate.py stress --customers 30000 --accounts 40000 --transactions 240000 --yes --out /data/stress`. The same page has a rule of thumb for the space |

A reset brings back the small bank.

## Tests

[testing.md](testing.md) says what each suite proves. This is what each one needs:

| Suite | Command | Needs |
| --- | --- | --- |
| Pages | `npm run typecheck --prefix web`, `npm run lint --prefix web`, `npm test --prefix web`, `npm run parity --prefix web` | Node.js |
| Pages in a browser | `npm run e2e --prefix web` | Chromium, port 4410 |
| Built site | `npm run e2e:site --prefix web` | Chromium, port 4420 |
| Pages on the server | `npm run e2e:server --prefix web` | Chromium, Docker, port 4420 |
| Every page in every look | `npm run quality --prefix web` | Chromium. The recorded run took 23 minutes, see `startedAt` and `finishedAt` in [browser-quality.json](../evidence/quality/browser-quality.json) |
| Contracts | `npm ci --prefix tools/contracts`, `npm run validate --prefix tools/contracts`, `npm test --prefix tools/contracts` | Node.js |
| Oracle | `python3 tools/oracle/run.py --all --check`, `cd tools/oracle && python3 -B -m unittest` | Python |
| Data generator | `cd tools/datagen && python3 -B -m unittest` | Python |
| Server | `mvn -f server/pom.xml verify` | Java, Maven, Docker for a PostgreSQL of its own |
| Sources for IBM i, without an IBM i | `npm ci --prefix tools/quality/sourceorbit --ignore-scripts`, `tools/native-check.sh --so tools/quality/sourceorbit/node_modules/.bin/so` | Node.js, Python, programs of PostgreSQL |
| Documents, rules, evidence | `node tools/docs/check.mjs`, `node tools/rules/build-index.mjs --check`, `node tools/evidence/index.mjs --check` | Node.js, `npm ci --prefix web` once |

Install Chromium once with `cd web && npx playwright install chromium`. On a fresh Linux add `--with-deps`, which installs system
packages and asks for administrator rights. `npm run e2e:server` builds and removes a sandbox of its own and does not touch yours.

Results become evidence only through the commands of [tools/evidence](../tools/evidence/README.md) and
[tools/parity](../tools/parity/README.md).

## Ports and settings

| Port | What answers | Change it with |
| --- | --- | --- |
| 8088 | pages of the sandbox | `NEXUS_WEB_HOST_PORT` |
| 8080 | REST interface | `NEXUS_SERVER_HOST_PORT` with Compose, `SERVER_PORT` without |
| 8081 | health and metrics, no sign-in | `NEXUS_MANAGEMENT_HOST_PORT` with Compose, `NEXUS_MANAGEMENT_PORT` without |
| 15432 | PostgreSQL of the sandbox | `NEXUS_DB_HOST_PORT` |
| 4300 | `npm run dev` | `npm run dev --prefix web -- --port 4301` |
| 4500 | `npm run preview:site` | `npm run preview:site --prefix web -- --port 4501` |
| 4410, 4420 | browser tests | `E2E_PORT` |
| 9090, 3000 | Prometheus and Grafana, only with the observability setup | [observability.md](observability.md) |

For Compose copy [.env.example](../.env.example) to `.env` and change the values there. The file explains every setting. Passwords of the
database are stored when the volume is created, see [a changed password](troubleshooting.md#a-database-password-was-changed).

The defaults are published and protect nothing. They are acceptable because no port leaves the machine. Before you change that, read
[SECURITY.md](../SECURITY.md).

## Clean up

| What | Command |
| --- | --- |
| Containers, network and data of the sandbox | `docker compose down --volumes` |
| The two images | `docker image rm nexus400/server:local nexus400/web:local` |
| Data sets | `rm -r tools/datagen/out` |
| Builds, installed packages, reports and `.env` | `git clean -ndX` lists what Git ignores, `git clean -fdX` deletes it |
| Chromium of Playwright | `cd web && npx playwright uninstall` |

Docker keeps layers and downloaded libraries in its build cache. `docker builder prune` empties it for all projects on the machine.
