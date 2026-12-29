# Web pages

One application for three engines. The page always names the one that answers.

| Engine | Where it runs | How the pages reach it |
|---|---|---|
| Browser simulation | TypeScript in the tab, no server, no sign-in | default build |
| Java reference | the server with `NEXUS_ENGINE=reference`, on PostgreSQL | build with `VITE_NEXUS_MODE=reference` |
| Native IBM i | the server with `NEXUS_ENGINE=native`, in front of Db2 for i | the same build as the Java reference |

The build only decides between the simulation and a server. Which engine a server runs is read from the header
`X-Nexus-Execution-Mode` of its answers, and nothing takes the place of an engine that does not answer. Native verification pending:
no run on an IBM i has been recorded.

## Develop

Node.js 22.22.2 or later, with version 24 from 24.15 on, as the tests need it. To look at the pages and to build them 22.12 or later is
enough.

```
npm ci
npm run dev                             # simulation
VITE_NEXUS_MODE=reference npm run dev   # server, by default on port 8080 of this machine
```

The development server passes `/api` on to `NEXUS_SERVER_HOST_PORT`, the setting of `compose.yaml`. `docker compose up --wait server`
in the root of the repository starts the server and its database.

| Setting of the build | Meaning |
|---|---|
| `VITE_NEXUS_MODE` | `reference` for a server. Anything else, or nothing, is the simulation. |
| `VITE_NEXUS_API` | Origin of the server when pages and server do not share one. The reference server itself accepts no other origin, so something in front of it has to. |

## The image

`web/Dockerfile` builds the pages for a server and puts nginx in front of them, with `deploy/web/nginx.conf`. It reads requests
completely before it passes them on and limits sign-in attempts, which the server leaves to whatever stands in front of it. It speaks
plain HTTP. Whoever opens it to a network has to add TLS.

## When an answer is missing

A request that was sent and not answered may have been posted. The pages keep its key, lock its fields and offer one thing: ask the
bank for the result of this key. Only when the bank has none does the button for sending it again appear, with the same key. The same
happens when the server itself cannot know, because it lost its database in the middle of a commit.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | rules, components and whole pages on the simulation, the client of the server with prepared answers |
| `npm run parity` | the shared scenarios on the simulation |
| `npm run e2e` | the pages in a browser, on the simulation |
| `npm run e2e:site` | the static site as it would be deployed, with its headers and its page for a wrong address |
| `npm run e2e:server` | the pages in a browser against the running stack of `compose.yaml` |
| `npm run quality` | every state and route in all widths, themes and languages, about half an hour, see [e2e/quality/README.md](e2e/quality/README.md) |
| `npm run visual` | a few screens against their stored pictures |

`npm run e2e:server` builds and starts a compose project of its own, `nexus400-e2e`, and removes it with its data at the end. It never
touches the project that `docker compose up` starts. When the project exists already it is used and stays. `E2E_COMPOSE_PROJECT`
names another one and `E2E_PORT` the port of the pages. The tests reset the bank, kill sessions of the database and restart the server,
so never point them at a project that somebody works with. The part `--project=contract` sends every shared scenario and every query
through the client of the pages, once to the server and once to the simulation, and compares the answers. What the contract leaves to
the engine is listed in `e2e-server/comparable.ts`.
