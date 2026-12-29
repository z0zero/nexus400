# Troubleshooting

Find the message that you see. Unless a section or row says something else, the failure was caused on purpose on Linux, and the remedy was
tried.

**First look, with Compose:** `docker compose ps --all` shows which service is not healthy, and `docker compose logs server` shows why. The
helpful sentence of the server stands at the end of `error.message` in the last line with `ERROR`.

- [Starting the sandbox](#starting-the-sandbox)
- [Signing in and working](#signing-in-and-working)
- [Data profiles](#data-profiles)
- [Browser](#browser)
- [Tests and checks](#tests-and-checks)
- [Behind a proxy with its own certificate](#behind-a-proxy-with-its-own-certificate)
- [IBM i](#ibm-i)

## Starting the sandbox

### A port is in use

| Message | From |
| --- | --- |
| `Bind for 127.0.0.1:8088 failed: port is already allocated` | Docker, another container has the port |
| `failed to bind host port 127.0.0.1:8088/tcp: address already in use` | Docker, another program has it |
| `listen EADDRINUSE: address already in use 127.0.0.1:4500` | `npm run preview:site` |
| `http://127.0.0.1:4410 is already used` | browser tests |

Stop the other program or take another port. For Compose copy [.env.example](../.env.example) to `.env`, change the port there and start
again. For the browser tests set `E2E_PORT`. [setup.md](setup.md#ports-and-settings) lists all of them. `npm run dev` helps itself: it
takes the next free port and prints it.

### Docker refuses

| Message | Cause | Remedy |
| --- | --- | --- |
| `permission denied while trying to connect to the docker API at unix:///var/run/docker.sock` | your user may not use Docker | Let the administrator add you to the group `docker`, then sign in again. The group is as powerful as root. Not tried here |
| `failed to connect to the docker API ... check if the path is correct and if the daemon is running` | Docker is not running | Start Docker Desktop or the service `docker` |

### A database password was changed

The server ends, and its log says `FATAL: password authentication failed for user "nexus400_server"`. PostgreSQL stored the passwords
when the volume was created. A new value in `.env` changes only what the server sends. Set the new passwords in the database too:

```
docker compose up --detach --wait database
docker compose exec database sh /docker-entrypoint-initdb.d/10-roles.sh
docker compose up --detach --wait
```

### The volume belongs to another installation

`service "migrate" didn't complete successfully: exit 1`, and `docker compose logs database` says `role "nexus400_server" does not exist`
or `password authentication failed for user "nexus400"`. The volume was created by an older version or with other settings.

The data is synthetic, so the short way is to throw it away: `docker compose down --volumes`, then start again. To keep it, run the
three commands above. That works when the volume still has the administrator `postgres`.

### The server does not accept the database

It ends right after the start. The sentence in its log names the way out:

| Sentence | Cause | Remedy |
| --- | --- | --- |
| `The schema is behind this server. Run the command migrate first.` | a new server on old tables | Compose does it by itself with `docker compose up --build --wait`. Without Compose run the command `migrate` |
| `The schema belongs to another version of the server. Start that one, the command migrate cannot go back.` | an old server on new tables | Check out the newer version again, or delete the volume |
| `The login of the server has the rights of the owner of the schema. Give it the one of the running server.` | `NEXUS_DB_USER` names the owner | Use the login `nexus400_server` |
| `The database holds the synthetic bank of the sandbox. Activate the profile 'sandbox' or configure another database.` | the profile is missing | Set `SPRING_PROFILES_ACTIVE=sandbox` for `migrate` and for the server |

### The database went away while the server runs

`/actuator/health/readiness` answers 503 and commands fail with `The database is not reachable.` Start it with
`docker compose up --detach --wait database`. The server finds it again by itself. [observability.md](observability.md#7-the-database-is-away)
shows the answers.

## Signing in and working

| What you see | Cause | Remedy |
| --- | --- | --- |
| `Sign in to continue.` (`NXB1300`) at the sign-in | wrong user or password | The user is a staff number such as `TELLER01`, the password is `NEXUS_DEMO_PASSWORD`, by default `nexus400-sandbox` |
| `Too many attempts from this address. Wait a minute, then sign in again.` | nginx limits the attempts, about 30 a minute | Wait. Scripts keep their session token instead of signing in for each request |
| You are signed out after a restart of the server | without `NEXUS_JWT_SECRET` each start has a new key | Sign in again, or set a key of at least 32 bytes in `.env` |
| `FORBIDDEN` (`NXB1301`) | the role may not do this | Choose the right person, [api.md](api.md#roles) lists the roles |
| `Close every till before end of day.` (`NXB1505`) | the fresh bank has one open till, the one of `TELLER01` | Close it as `TELLER01` on page **Cash and till**. `HEADTLR01` can close it for an absent teller. The fresh till holds Rp100.000.000 |
| `Open a till before handling cash.` (`NXB1502`) | the till is closed, or was closed a moment ago | Open it on the same page |
| `BUSINESS_DAY_CLOSED` (`NXB1501`) | the end of day has run and the next day has not been opened | Go on with the batches as `OPER01`. At the end of a month the end of month comes first, then the start of day |
| `The posting kept conflicting with other work.` (`NXB1203`) after **Reset sandbox data** | the reset waits for work that is running, and a batch of a large bank took too long | Wait until the batch has ended, then reset again. Nothing was deleted |
| `The maker cannot decide on their own request or order.` (`NXB1303`) | a second person has to decide | Decide as someone else, for example `HEADTLR02` instead of `HEADTLR01` |

If an answer never arrives, do not enter the work a second time. The page offers to ask for the result of the same request.
[api.md](api.md#when-the-outcome-is-unknown) explains it.

## Data profiles

| Message | Cause | Remedy |
| --- | --- | --- |
| `Not loaded. 20 other sessions use the database. Stop the server first` | the server is running | `docker compose stop server web`, load, then start again |
| `password authentication failed for user "nexus400"` | `PGPASSWORD` is missing or is the one of the server | Use the password of the owner, `NEXUS_DB_OWNER_PASSWORD` |
| `The profile large is big. Run again with --yes to confirm.` | `large` and `stress` need a lot of space | Read what it says about the space, then add `--yes` |
| `Anything above 10,000 transactions needs --allow-large` | the load takes minutes | Add the option |

An interrupted load changes nothing, because it is one transaction.

## Browser

| What you see | Cause | Remedy |
| --- | --- | --- |
| `This browser keeps nothing for this site` | the browser refuses storage, for example because all site data is blocked | You can work, but a reload starts the bank again. Allow site data for this address to keep it |
| `This tab is almost out of storage` | very many postings in one tab | Reset the sandbox soon. Not provoked here |
| The posted work is gone | the simulation belongs to one tab, and the tab was closed | Nothing brings it back. Use the server when the work has to stay |
| Two tabs show different banks | each tab has a simulation of its own | This is intended |

## Tests and checks

| Message | Cause | Remedy |
| --- | --- | --- |
| `Executable doesn't exist at ...` from Playwright | the browser is not installed | `cd web && npx playwright install chromium` |
| `No site in ... Run "npm run build:site" in web first.` | the site was not built | `npm run build:site --prefix web` |
| `The rule index is not current.` | a rule or a source that it points to has changed | `node tools/rules/build-index.mjs`, then commit the file that it names |
| `evidence/index.json is not up to date.` | an evidence file was added or changed | `node tools/evidence/index.mjs`, then commit both. Never edit an evidence file by hand |
| `something it tested has changed since` | the evidence belongs to an earlier version of the code | This is a note and no error. Repeat the run before a release |
| `PostgreSQL` programs not found by the interpreter | the server programs are missing or in an unusual folder | Install PostgreSQL 16 or later, or set `RPGRUN_PG_BIN` to the folder with `initdb` |
| The server tests cannot start a container | Docker is not running or refuses | See [Docker refuses](#docker-refuses) |

The last two rows come from the documents of the tools and were not provoked.

## Behind a proxy with its own certificate

Some companies open TLS connections at their proxy and sign them with a certificate of their own. The build of the server then stops with

```
Non-resolvable parent POM ... PKIX path building failed: ... unable to find valid certification path to requested target
```

Do not switch off the check of certificates. Tell the builds which certificates to trust. Images of Docker know neither your
certificates nor, in the case of Java, your proxy.

1. Put the certificates of your company into a folder of its own outside the repository, one file for each: `certificates/one.crt`,
   `certificates/two.crt`. `keytool` reads only the first certificate of a file. Write all of them into `certificates.pem` as well.
2. Add this `Dockerfile` next to them, with the address of your proxy:

   ```
   FROM maven:3.9-eclipse-temurin-21 AS maven
   COPY certificates /tmp/certificates
   RUN for file in /tmp/certificates/*; do keytool -importcert -noprompt -cacerts -storepass changeit -alias "$(basename "$file")" -file "$file"; done
   ENV JAVA_TOOL_OPTIONS="-Dhttps.proxyHost=proxy.example.com -Dhttps.proxyPort=3128"

   FROM node:22-alpine AS node
   COPY certificates.pem /etc/certificates.pem
   ENV NODE_EXTRA_CA_CERTS=/etc/certificates.pem HTTPS_PROXY=http://proxy.example.com:3128
   ```

3. Build both images in that folder:

   ```
   docker build --target maven --tag local/maven:proxy .
   docker build --target node --tag local/node:proxy .
   ```

4. Write a file `proxy.yaml` that puts them in the place of the public ones, and name it in `.env` with
   `COMPOSE_FILE=compose.yaml:/path/to/proxy.yaml`:

   ```
   services:
     server:
       build:
         additional_contexts:
           maven:3.9-eclipse-temurin-21: docker-image://local/maven:proxy
     web:
       build:
         additional_contexts:
           node:22-alpine: docker-image://local/node:proxy
   ```

5. Run `docker compose up --build --wait` as usual.

This was tried with a proxy on the same machine. Such a proxy needs `network: host` below each `build:` as well, because `127.0.0.1` in a
container is the container. The certificates are only in the images that build, not in those that run.

Outside Docker the same two facts count. Node.js reads the certificates from the file in `NODE_EXTRA_CA_CERTS`. Java reads its own trust
store and takes the proxy from `JAVA_TOOL_OPTIONS`. Docker itself needs the proxy in the settings of its service to pull images.

## IBM i

NATIVE VERIFICATION PENDING: these messages were read in the sources of [native/ibmi](../native/ibmi/README.md) and in the documentation
of IBM. Nobody has seen them on a system. `build/build.sh diag` collects job logs, commitment definitions, the state of the
batches and journal entries, and changes nothing.

### Build

| Message | Cause | Remedy |
| --- | --- | --- |
| `The command 'system' is missing. This is not IBM i PASE, use -n to print the commands.` | the script runs on another system | Run it on the IBM i in PASE, for example after `CALL QP2TERM` or over SSH |
| `PGMLIB is not an object name of at most 10 capitals` | small letters or a long name | Choose a name such as `NXTEST1` |
| `PGMLIB and DTALIB must differ` | both name one library | Use two |
| `Build stopped while ...` | the command of that step failed | `DSPJOBLOG` has the reason, `WRKSPLF` the compiler listing. Then repeat the build |
| The command waits and nothing happens | message CPA7025 asks about a journal receiver that was never saved | Answer `I` in message queue QSYSOPR |
| An index keeps its old columns | a build does not replace an index that exists | Drop the index, then build again |
| `Authorities are incomplete, stopped while ...` | the profile lacks `*ALLOBJ` or `*SECADM` | Use the right profile and repeat `auth` |

### Data and tests

| Message | Cause | Remedy |
| --- | --- | --- |
| `This is not a sandbox, nothing was changed` | the build was made with `DATA=*NO`, so data area `NXFAULT` is missing | Intended. Only a sandbox build can be emptied |
| `The business date must look like 2026-02-13, nothing was changed`, `The business date must not be before 2026-01-02, nothing was changed` | wrong `BUSDATE` | Give a business day from 2 January 2026 on |
| `The reset failed, see the job log and check the triggers of NXDATA` | another job has a table open, or a step failed | End 5250 and JDBC sessions, repeat `reset`. The triggers that protect the records may still be off, and a complete reset switches them on again |
| `Tests failed or could not run, see the report and the job log` | a scenario differs, or `NXBATCHS` is not active | The report shows the differences below the failed test. Start the subsystem with `STRSBS` |
| Every command answers `FAULT_INJECTED` | `NXFAULT` still names a point | `CHGDTAARA DTAARA(NEXUS400/NXFAULT *ALL) VALUE(' ')` |

### Batches

| Message | Cause | Remedy |
| --- | --- | --- |
| `... is not the next batch. The next one is ...` | wrong order | Call the one that the message names, or `NXDAY` |
| `EOD of ... stopped. NXB1505 ...` | a till is open | Close it, then call the program again |
| `... Remove the cause, then call NXEOD again. It goes on with the first step that is not done` | a step failed | Do that. Finished steps are not repeated |
| `The outcome is unknown.` | the job got no answer from the last step | Look at the run in `NXBCH01` or with `diag`, then call the program again |
| `EOD of ... is not done, its state is ... The log of job ... has the cause.` | the submitted job ended without finishing the run | Read the log of that job, remove the cause, call `NXDAY` again |
| `Job ... has not ended after two hours. Check it with WRKJOB, and that subsystem NXBATCHS is active` | the job waits in the queue, or works on something large | `STRSBS SBSD(NEXUS400/NXBATCHS)`, or let it finish |
| `The job was not submitted. The job log has the reason.` on `NXBCH01` | the profile lacks the group `NXOPR` | Add it as a supplemental group |

### Screens

| Message | Cause | Remedy |
| --- | --- | --- |
| `Your profile has no active application user. Ask the administrator.` | no row in `IBMI_PROFILE` for this profile | Add one, see [native-operations.md](native-operations.md#5-close-the-objects-and-add-users) |
| `The result is unknown. Press F10 again. The same request posts at most once.` | the answer of the program was lost | Press F10. Do not enter the transfer again |
| `The data could not be read, perhaps because it is in use. Try again.` | a lock, SQL0913 in the job log | Press Enter again. If it stays, look for the job that holds the lock with `WRKOBJLCK` |
| Postings wait or are refused while someone checks the books | a reconciliation holds the business day until it ends | Run it after the branches have closed |

### Server in front of the IBM i

`GET /actuator/health` on the management port names the state. The meaning of each is in
[native-mode.md](../server/docs/native-mode.md#health-and-diagnostics).

| State | Look at |
| --- | --- |
| `NOT_CONFIGURED` | the variables that the reason names |
| `UNREACHABLE` | host name, ports of the host servers, and whether the trust store holds the authority of the IBM i |
| `INCOMPLETE` | password of the profile, authority, missing views or procedures, no business day. After a refused password correct it and restart the server, because it does not try again |
| commands answer 503 `NATIVE_UNAVAILABLE` | the IBM i cannot be reached. No other engine answers in its place |
