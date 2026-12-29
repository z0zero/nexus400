# Static site

The simulation alone, for a visitor's browser: no login, no server, no request to another origin. `vercel.json` at the root of the repository describes the build and the headers. Nothing in this repository deploys it.

```
cd web
npm run build:site     # builds web/dist and checks it against its own policy
npm run preview:site   # serves it on http://127.0.0.1:4500 with the headers of vercel.json
npm run e2e:site       # browser tests of the built files
```

| File | What it does |
| --- | --- |
| `config.mjs` | Reads `vercel.json` and tells which headers a path gets. Two rules for one header are an error. |
| `serve.mjs` | Local server with those headers, compression and the 404 page. For tests and a look at the build, not for the public. |
| `check.mjs` | Fails the build when a page has an inline script or an unknown inline style, when a file cached for a year has no hash in its name, when the worker misses a file, or when `licenses/` lacks the licence of a package in the pages. |
| `worker.js` | Keeps the application after the first visit. The build adds the list of files and a version. |

The page may connect to nothing (`connect-src 'none'`), so what a visitor enters cannot leave the browser. Only the worker may fetch, and only from its own origin. The one inline style fixes the order of the cascade layers. If its text changes, the check prints the hash for `vercel.json`.

Not covered here: how the host itself matches the sources in `vercel.json`, and Strict-Transport-Security, which belongs to the domain.
