# Nexus400

An original core banking sandbox and IBM i modernization portfolio. Work in progress. All data is synthetic.

## Run it

With Docker, web pages, Java server and PostgreSQL together:

```
docker compose up --build --wait
```

Then open http://localhost:8088 and sign in, for example as `TELLER01`. Everybody shares the password of the sandbox, whose default is
in [.env.example](.env.example), like every other setting. Nothing has to be set before the first start. All ports listen on this
machine only. `docker compose down --volumes` removes the containers and the data.

The pages also run without any server, on a simulation inside the browser. How, and how both are tested, is in
[web/README.md](web/README.md). What the server needs outside this sandbox is in [server/docs/operation.md](server/docs/operation.md).
