#!/usr/bin/env python3
"""Runs one profile from generation to the reconciliation of the reference server and measures every step. See README.md.

Everything it creates is its own: a folder, a PostgreSQL container with a random name and port, and a server process. All of it is
removed at the end.
"""
import argparse
import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATABASE, OWNER, LOGIN, STAFF_PASSWORD = "nexus400_sandbox", "nexus400", "nexus400_server", "nexus400-sandbox"
QUERIES = {"overview": "/overview", "customers": "/customers?size=50", "statement": "/accounts/{account}/statement?size=50",
           "journals": "/journals?size=50", "trial balance": "/gl/trial-balance", "balance sheet": "/reports/balance-sheet",
           "income statement": "/reports/income-statement", "payment orders": "/payments/orders?size=50", "approvals": "/approvals?size=50"}
NEXT_BATCHES = (("EOD", "2026-01-30"), ("EOM", "2026-01-30"), ("SOD", "2026-02-02"))
SIZES = ("customers", "accounts", "transactions")


def step(title, command, **options):
    """Runs a child process and returns seconds and peak memory."""
    print(f"\n== {title}\n$ {' '.join(map(str, command))}", flush=True)
    started = time.monotonic()
    process = subprocess.Popen(list(map(str, command)), **options)
    _, status, usage = os.wait4(process.pid, 0)
    process.returncode = os.waitstatus_to_exitcode(status)
    if process.returncode:
        raise SystemExit(f"{title} ended with code {process.returncode}")
    return {"seconds": round(time.monotonic() - started, 1), "peakMiB": round(usage.ru_maxrss / 1024)}


def output(*command):
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout.strip()


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class Database:
    def __init__(self, memory):
        self.name, self.port, self.memory = f"nx-datagen-{secrets.token_hex(4)}", free_port(), memory
        self.owner = {"NEXUS_DB_NAME": DATABASE, "NEXUS_DB_OWNER": OWNER, "NEXUS_DB_OWNER_PASSWORD": secrets.token_hex(12)}
        self.login = {"NEXUS_DB_NAME": DATABASE, "NEXUS_DB_USER": LOGIN, "NEXUS_DB_PASSWORD": secrets.token_hex(12)}

    def __enter__(self):
        settings = {"POSTGRES_PASSWORD": secrets.token_hex(12), **self.owner, **self.login}
        output("docker", "run", "--detach", "--name", self.name, "--memory", self.memory, "--shm-size", "256m",
               *(part for name, value in settings.items() for part in ("--env", f"{name}={value}")),
               "--volume", f"{ROOT}/deploy/postgres:/docker-entrypoint-initdb.d:ro", "--publish", f"127.0.0.1:{self.port}:5432",
               "postgres:17-alpine")
        for _ in range(120):
            probe = ["docker", "exec", self.name, "pg_isready", "--quiet", "--host", "127.0.0.1", "--username", OWNER, "--dbname", DATABASE]
            if subprocess.run(probe, capture_output=True).returncode == 0:
                return self
            time.sleep(0.5)
        raise SystemExit(f"{self.name} did not become ready")

    def __exit__(self, *_):
        subprocess.run(["docker", "rm", "--force", "--volumes", self.name], capture_output=True)

    def peak_memory(self):
        """Peak of the container, page cache included."""
        files = "/sys/fs/cgroup/memory.peak", "/sys/fs/cgroup/memory/memory.max_usage_in_bytes"  # control groups version 2 and 1
        return round(int(output("docker", "exec", self.name, "sh", "-c", f"cat {files[0]} 2>/dev/null || cat {files[1]}")) / 2 ** 20)


def migrate(jar, database, log):
    """Applies the migrations of the server as the owner of the database."""
    environment = {**os.environ, **database.owner, "NEXUS_DB_HOST": "127.0.0.1", "NEXUS_DB_PORT": str(database.port),
                   "SPRING_PROFILES_ACTIVE": "sandbox"}
    with log.open("ab") as file:
        if subprocess.run(["java", "-jar", str(jar), "migrate"], env=environment, stdout=file, stderr=file).returncode:
            raise SystemExit(f"The migrations failed, see {log}")


class Server:
    """The reference server on the database, with a login that cannot change the schema."""

    def __init__(self, jar, database, log):
        self.port, self.management, self.token, self.log = free_port(), free_port(), None, log
        self.environment = {**os.environ, **database.login, "NEXUS_DB_HOST": "127.0.0.1", "NEXUS_DB_PORT": str(database.port),
                            "NEXUS_DEMO_PASSWORD": STAFF_PASSWORD,
                            "SERVER_PORT": str(self.port), "SERVER_ADDRESS": "127.0.0.1", "NEXUS_MANAGEMENT_PORT": str(self.management),
                            "SPRING_PROFILES_ACTIVE": "sandbox"}
        self.command = ["java", "-Xmx768m", "-jar", str(jar)]
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def __enter__(self):
        with self.log.open("ab") as log:
            self.process = subprocess.Popen(self.command, env=self.environment, stdout=log, stderr=log)
        for _ in range(240):
            if self.process.poll() is not None:
                break
            try:
                self.opener.open(f"http://127.0.0.1:{self.management}/actuator/health/readiness", timeout=5).close()
                return self
            except (urllib.error.URLError, OSError):
                time.sleep(0.5)
        self.__exit__()
        raise SystemExit(f"The server did not start, see {self.log}")

    def __exit__(self, *_):
        self.process.terminate()
        self.process.wait()

    def call(self, path, body=None, headers=None):
        headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {self.token}"} if self.token else {}), **(headers or {})}
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}/api/v1{path}", data, headers)
        started = time.monotonic()
        try:
            with self.opener.open(request, timeout=7200) as answer:
                return json.load(answer), round(time.monotonic() - started, 3)
        except urllib.error.HTTPError as problem:
            raise SystemExit(f"{path} answered {problem.code}: {problem.read().decode()}") from problem

    def submit(self, name, payload):
        return self.call(f"/commands/{name}", payload, {"Idempotency-Key": f"trial-{secrets.token_hex(8)}"})

    def sign_in(self, user):
        self.token = None
        self.token = self.call("/auth/login", {"userId": user, "password": STAFF_PASSWORD})[0]["token"]


def busiest_account(folder):
    """The account with the most journal lines among the first ones of the file."""
    counts = {}
    with (folder / "journal_line.csv").open(encoding="utf-8") as file:
        for _, line in zip(range(200_000), file):
            number = line.split(",")[5]
            if len(number) == 12 and number[3:6] != "530":
                counts[number] = counts.get(number, 0) + 1
    return max(counts, key=counts.get)


def reconcile(server):
    """Returns the seconds of a reconciliation that passed."""
    answer, elapsed = server.submit("reconcile", {})
    checks = answer["result"]["checks"]
    if len(checks) != 8 or any(check["result"] != "PASS" for check in checks):
        raise SystemExit(f"RECONCILE failed: {json.dumps(answer)}")
    print("RECONCILE:", ", ".join(f"{check['check']} {check['result']}" for check in checks), f"in {elapsed} s")
    return elapsed


def use(server, results, folder):
    server.sign_in("OPER01")
    print("Business day:", json.dumps(server.call("/system/business-day")[0]))
    results["reconcileSeconds"] = [reconcile(server) for _ in range(3)]
    server.sign_in("AUDITOR01")
    account, results["querySeconds"] = busiest_account(folder), {}
    for name, path in QUERIES.items():
        results["querySeconds"][name] = server.call(path.format(account=account))[1]
    print("Queries in seconds:", json.dumps(results["querySeconds"]))


def run_batches(server, results):
    """Closes the open date with its month and opens the next one."""
    server.sign_in("OPER01")
    results["batches"] = {}
    for kind, day in NEXT_BATCHES:
        answer, elapsed = server.submit("batch-run", {"kind": kind, "businessDate": day})
        if answer["status"] != "COMPLETED":
            raise SystemExit(f"{kind} failed: {json.dumps(answer)}")
        journals = sum(step["journalCount"] for step in answer["result"]["steps"])
        results["batches"][kind] = {"seconds": elapsed, "journals": journals}
        print(f"{kind} for {day} completed with {journals:,} journals in {elapsed} s")
    reconcile(server)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("profile", choices=("demo", "small", "medium", "large", "stress"))
    for name in SIZES:
        parser.add_argument(f"--{name}", type=int, help="stress only")
    parser.add_argument("--jar", type=Path, default=ROOT / "server/target/nexus400-server.jar", help="the packaged reference server")
    parser.add_argument("--memory", default="2g", help="memory limit of the database container")
    parser.add_argument("--batches", action="store_true", help="also run EOD and EOM for the open date and SOD for the next one")
    parser.add_argument("--work", type=Path, default=HERE / "out", help="where the data set is written")
    parser.add_argument("--report", type=Path, help="write all measurements to this JSON file")
    options = parser.parse_args()
    given = [f"--{name}={getattr(options, name)}" for name in SIZES if getattr(options, name) is not None]
    if len(given) != (len(SIZES) if options.profile == "stress" else 0):
        parser.error("stress needs --customers, --accounts and --transactions. The sizes of the other profiles are fixed")
    if not options.jar.is_file():
        raise SystemExit(f"{options.jar} does not exist. Build it with: mvn -f server package -DskipTests")
    work = options.work / f"trial-{options.profile}-{secrets.token_hex(4)}"
    work.mkdir(parents=True)
    python, results = [sys.executable], {"profile": options.profile, "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    try:
        for name in ("first", "second"):
            results[f"generate {name}"] = step(f"Generate, {name} run", [*python, HERE / "generate.py", options.profile, *given, "--out", work / name,
                                                                      "--quiet", "--yes"])
        first, second = ((work / name / "manifest.json").read_bytes() for name in ("first", "second"))
        if first != second:
            raise SystemExit("Two runs gave different manifests")
        print("Both runs gave the same manifest, which holds the SHA-256 of every file")
        shutil.rmtree(work / "second")
        results["manifestSha256"], files = hashlib.sha256(first).hexdigest(), json.loads(first)["files"]
        results["rows"], results["csvBytes"] = sum(file["rows"] for file in files), sum(file["bytes"] for file in files)
        folder = work / "first"
        results["verify"] = step("Verify the files", [*python, HERE / "verify.py", folder])
        with Database(options.memory) as database:
            print(f"\n== Migrate {database.name} and start the server once")
            migrate(options.jar, database, work / "server.log")
            with Server(options.jar, database, work / "server.log"):
                pass
            report = work / "load.json"
            results["load"] = step("Load", [*python, HERE / "load_postgres.py", folder, "--database", DATABASE, "--host", "127.0.0.1",
                                            "--port", database.port, "--username", OWNER, "--replace", "--allow-large", "--report", report],
                                   env={**os.environ, "PGPASSWORD": database.owner["NEXUS_DB_OWNER_PASSWORD"]})
            results["load"].update(json.loads(report.read_text(encoding="utf-8")))
            results["databasePeakMiB"] = database.peak_memory()
            print("\n== Reconcile and read with the server")
            with Server(options.jar, database, work / "server.log") as server:
                use(server, results, folder)
                if options.batches:
                    run_batches(server, results)
    finally:
        shutil.rmtree(work)
    print("\n" + json.dumps(results, indent=2))
    if options.report:
        options.report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
