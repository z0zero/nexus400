# Deployment

**Nothing has been deployed.** The static demo is prepared for a public host and was tried only with a local server that sends the same
headers. A deployment is BLOCKED here, because no public host was used. The server and the programs for IBM i are not meant for a public
address at all.

| What | Where it may run |
| --- | --- |
| Static demo: the pages with the simulation | any host for static files that can send the headers below |
| Server with PostgreSQL | your own machine. For anything else see [below](#the-server-outside-a-sandbox) |
| Programs for IBM i | a sandbox library on a system that you may use, see [native-operations.md](native-operations.md) |

## Static demo

The demo is a folder of files. The bank runs in the browser of the visitor, so there is no server, no sign-in, no shared state and
nothing that a visitor could break for another one. The reasons are in [ADR 0010](adr/0010-static-demo.md).

### Build and look at it first

```
npm ci --prefix web
npm run build:site --prefix web
npm run preview:site --prefix web
```

The build writes `web/dist` and ends with an error when a page would break the policy that the host sends with it, or when a package
in it has no licence text. Publish the folder as a whole: `licenses/` holds the texts that must go with the pages.
The preview answers on http://localhost:4500 with the headers of [vercel.json](../vercel.json), compression and the page for a wrong
address. `npm run e2e:site --prefix web` tries the same in Chromium. The parts are described in
[tools/site](../tools/site/README.md).

### Vercel

[vercel.json](../vercel.json) holds everything that the host has to know:

- **Build.** It installs and builds `web` and publishes `web/dist`.
- **Headers for every file.** No other site may show the pages in a frame, and the pages get no camera, location, payment or other
  device of the visitor.
- **Content Security Policy for the pages.** Only the scripts and fonts of the site itself run, and a page may not connect to anything
  (`connect-src 'none'`). What a visitor enters cannot leave the browser.
- **Service worker.** `sw.js` has its own policy, because it alone may fetch, and only from the same site. It is never cached. The files
  below `assets` carry a hash in their name and are cached for a year.

To deploy, import the repository as a project and leave the root directory at the root of the repository. The build reads `contracts`,
`evidence`, `native` and `server` as well as `web`, because the pages show the rules, the evidence and the sources. Choose a Node.js
version from 22.12 on in the settings of the project. No environment variable is needed. `VITE_NEXUS_MODE` must stay empty,
otherwise the pages look for a server.

Switch off what the host would add to the pages, such as a toolbar or a counter of visitors: the policy blocks it, and the browser then
reports errors. Read the terms of the plan before you use a free one. Some of them exclude commercial use.

### Another host

Any host works that can do the following:

- serve the content of `web/dist` at the root of an address. The page for a wrong address expects it there
- send the headers of `vercel.json`. Two rules never set the same header
- use HTTPS. Browsers accept a service worker nowhere else, except on the own machine
- answer an unknown address with status 404 and `404.html`, not with the first page. The pages need no rewriting, because their addresses
  have a number sign, for example `/#/journal`

### After a real deployment

The local server reads the patterns of `vercel.json` as regular expressions. Whether the host reads them in the same way is only known
after a deployment. Check it from a terminal:

```
SITE=https://your-address.example
curl --silent --head $SITE/ | grep -i -E 'content-security|x-frame|x-content|referrer|permissions|cross-origin'
curl --silent --head $SITE/sw.js | grep -i -E 'content-security|cache-control'
curl --silent --head $SITE/$(curl --silent $SITE/ | grep -o 'assets/[^"]*' | head -1) | grep -i cache-control
curl --silent --output /dev/null --write-out '%{http_code}\n' $SITE/none
```

1. The first page has seven of these headers, among them the policy with `connect-src 'none'`.
2. `sw.js` has the policy with `connect-src 'self'` and `no-cache`.
3. A file below `assets` may be cached for a year.
4. An unknown address gives 404.

Then look at it in a browser:

1. Open the site with the developer tools. The console shows no blocked script, style or connection.
2. Post a transfer, reload the page and find it in the journal.
3. Load the page a second time without a network. It still opens.
4. Open an address that does not exist. A page in English and Indonesian leads back.
5. The head of every page says **Sandbox** and **Browser simulation**.

`Strict-Transport-Security` is not in `vercel.json`, because it binds the whole domain. Set it where the domain is managed.

Until somebody has done this, do not call the public demo verified.

## The server outside a sandbox

The server is part of a sandbox. It has one published password for all staff and no administration of users, and it holds invented data.
Do not put real data into it.

If you open it to a network for a trial, [operation.md](../server/docs/operation.md) names what has to stand around it: a proxy with TLS,
which reads requests completely and limits attempts to sign in, separate database roles, a backup, and limits for time and memory. The
profile `sandbox` is what makes the published password work. Without it the server refuses a database that holds the synthetic bank. [observability.md](observability.md) says what is missing
to watch it. [limitations.md](limitations.md) lists what a real bank needs and this project does not have.
