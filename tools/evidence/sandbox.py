"""A compose project of its own for one evidence run, reached from outside: HTTP, SQL and signals."""
import http.client
import json
import os
import signal
import subprocess
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PASSWORD = os.environ.get('NEXUS_DEMO_PASSWORD', 'nexus400-sandbox')
TESTED = ('compose.yaml', 'contracts', 'deploy', 'server', 'tools/evidence')


def output(*command, **options):
    return subprocess.run(command, check=True, text=True, stdout=subprocess.PIPE, cwd=ROOT, **options).stdout.strip()


class Lost(Exception):
    """The connection broke, so the client does not know what became of its request."""


class Client:
    """One signed-in user. A steady client keeps its connection, any other one opens a new one for every request."""

    def __init__(self, bank, user, steady=False):
        self.bank = bank
        self.user = user
        self.steady = steady
        self.connection = None
        self.token = None

    def send(self, method, path, body=None, headers=None, timeout=60):
        """Returns the HTTP status and the JSON body."""
        try:
            if self.connection is None:
                self.connection = http.client.HTTPConnection('127.0.0.1', self.bank.port, timeout=timeout)
            self.connection.request(method, path, None if body is None else json.dumps(body),
                                    {'Content-Type': 'application/json'} | (headers or {}))
            response = self.connection.getresponse()
            answer = response.status, json.loads(response.read())
        except (OSError, http.client.HTTPException) as failure:
            self.hang_up()
            raise Lost(type(failure).__name__) from failure
        if not self.steady:
            self.hang_up()
        return answer

    def hang_up(self):
        if self.connection is not None:
            self.connection.close()
            self.connection = None

    def authorised(self, method, path, body=None, headers=None):
        """Signs in when needed, also after a restart that ended every session."""
        for _ in range(2):
            if self.token is None:
                status, session = self.send('POST', '/api/v1/auth/login', {'userId': self.user, 'password': PASSWORD})
                if status != 200:
                    raise Lost(f'sign-in {status}')
                self.token = session['token']
            status, answer = self.send(method, path, body, {'Authorization': f'Bearer {self.token}'} | (headers or {}))
            if status != 401:
                break
            self.token = None
        return status, answer

    def get(self, path):
        status, answer = self.authorised('GET', path)
        if status != 200:
            raise RuntimeError(f'GET {path} gave {status}: {answer}')
        return answer

    def command(self, path, payload, key=None):
        """Returns the result envelope, whatever its status is."""
        return self.authorised('POST', f'/api/v1/commands/{path}', payload,
                               {'Idempotency-Key': key or str(uuid.uuid4())})[1]


class Sandbox:
    """Builds the checked-out commit, starts it with an empty volume and removes containers and volume at the end."""

    def __init__(self, name):
        self.project = f'nexus400-evidence-{name}'
        self.commit = output('git', 'rev-parse', 'HEAD')
        # Port 0 lets the system choose, so a run does not collide with a sandbox that somebody works with.
        self.environment = os.environ | {
            'NEXUS_COMMIT': self.commit, 'NEXUS_SERVER_HOST_PORT': '0', 'NEXUS_MANAGEMENT_HOST_PORT': '0',
            'NEXUS_DB_HOST_PORT': '0'}
        self.port = None

    def compose(self, *arguments):
        return output('docker', 'compose', '--progress', 'quiet', '--project-name', self.project, *arguments,
                      env=self.environment)

    def __enter__(self):
        if output('git', 'status', '--porcelain', '--', *TESTED):
            sys.exit('Commit your changes first: the evidence names the commit that was tested.')
        if self.compose('ps', '--all', '--quiet'):
            sys.exit(f'Project {self.project} exists already. Remove it, or wait until its run has finished.')
        signal.signal(signal.SIGTERM, lambda *_: sys.exit('Stopped'))
        self.compose('build', 'server')
        try:
            self.start()
        except BaseException:
            self.remove()
            raise
        return self

    def __exit__(self, *_):
        self.remove()

    def remove(self):
        self.compose('down', '--volumes', '--remove-orphans')

    def start(self, *services):
        """Starts what is not running and waits until it is healthy. The pages are not part of a measurement."""
        self.compose('up', '--detach', '--wait', '--no-build', *(services or ['server']))
        self.port = int(self.compose('port', 'server', '8080').rsplit(':', 1)[1])

    def kill_server(self):
        self.compose('kill', '--signal', 'KILL', 'server')

    def management(self, path):
        """Status and text of the management port, which is only reached on this machine."""
        connection = http.client.HTTPConnection('127.0.0.1', int(self.compose('port', 'server', '8081').rsplit(':', 1)[1]),
                                                timeout=30)
        try:
            connection.request('GET', path)
            response = connection.getresponse()
            return response.status, response.read().decode()
        finally:
            connection.close()

    def psql(self, statement):
        """The command line of a database session of the administrator, who also sees what the server waits for."""
        return ('docker', 'compose', '--project-name', self.project, 'exec', '--no-TTY', '--env', 'PGOPTIONS=-csearch_path=nexus',
                'database', 'psql', '--username', 'postgres', '--dbname', 'nexus400', '--no-psqlrc', '--quiet', '--tuples-only',
                '--no-align', '--set', 'ON_ERROR_STOP=1', '--command', statement)

    def sql(self, query):
        return output(*self.psql(query), env=self.environment)

    def number(self, query):
        return int(self.sql(query))

    def wait_for(self, query, expected, seconds=60):
        """Waits until a query gives the expected text."""
        deadline = time.monotonic() + seconds
        while (found := self.sql(query)) != expected:
            if time.monotonic() > deadline:
                raise TimeoutError(f'{query} gave {found!r} instead of {expected!r}')
            time.sleep(0.1)
