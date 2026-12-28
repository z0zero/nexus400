import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PgClient } from './client.mjs';

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const USER = 'standin';
const SETTINGS = {
  listen_addresses: '', fsync: 'off', synchronous_commit: 'off', full_page_writes: 'off', wal_level: 'minimal', max_wal_senders: '0',
  shared_buffers: '64MB', max_connections: '20', autovacuum: 'off', timezone: 'UTC', log_timezone: 'UTC', datestyle: 'ISO, YMD', logging_collector: 'off',
};

/** Newest installed PostgreSQL 16 or later: RPGRUN_PG_BIN, the Debian layout, then the PATH. */
export function findBin() {
  const candidates = [process.env.RPGRUN_PG_BIN];
  const debian = '/usr/lib/postgresql';
  if (existsSync(debian)) candidates.push(...readdirSync(debian).filter((v) => Number(v) >= 16).sort((a, b) => b - a).map((v) => path.join(debian, v, 'bin')));
  candidates.push(...(process.env.PATH ?? '').split(path.delimiter));
  const bin = candidates.find((d) => d && existsSync(path.join(d, 'initdb')) && existsSync(path.join(d, 'postgres')));
  if (!bin) throw new Error('No PostgreSQL 16 server programs found. Install them or set RPGRUN_PG_BIN to their directory.');
  return bin;
}

/**
 * A private PostgreSQL cluster in a temporary directory, reachable only through a socket file there.
 * PostgreSQL refuses to run as root, so root starts it in a user namespace of its own.
 */
export class PgServer {
  constructor({ dir = process.env.RPGRUN_DIR ?? os.tmpdir() } = {}) {
    this.bin = findBin();
    mkdirSync(dir, { recursive: true });
    this.home = mkdtempSync(path.join(dir, 'rpgrun-'));
    this.data = path.join(this.home, 'data');
    this.prefix = process.getuid?.() === 0 ? ['unshare', '--user', '--map-user=1000', '--map-group=1000'] : [];
    this.clients = [];
    this.leave = () => this.stop();
    this.interrupted = (signal) => { this.stop(); process.exit(signal === 'SIGINT' ? 130 : 143); };
    process.once('exit', this.leave);
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, this.interrupted);
    try { this.start(); } catch (e) { this.stop(); throw e; }
  }

  start() {
    const env = { PATH: process.env.PATH, LC_ALL: 'C.UTF-8', TZ: 'UTC' };
    const [cmd, ...args] = [...this.prefix, path.join(this.bin, 'initdb'), '-D', this.data, '-U', USER, '-A', 'trust', '--encoding=UTF8', '--locale=C', '--no-sync', '--no-instructions'];
    const init = spawnSync(cmd, args, { env, encoding: 'utf8' });
    if (init.status !== 0) throw new Error(`initdb failed: ${init.error?.message ?? init.stderr}`);
    const settings = Object.entries({ ...SETTINGS, unix_socket_directories: this.home }).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
    // The server must not outlive this process, whatever ends it.
    const [run, ...rest] = [...this.prefix, 'setpriv', '--pdeathsig', 'INT', path.join(this.bin, 'postgres'), '-D', this.data, ...settings];
    this.log = path.join(this.home, 'server.log');
    this.child = spawn('/bin/sh', ['-c', `exec "$@" 2>>"${this.log}"`, 'sh', run, ...rest], { env, stdio: 'ignore' });
    this.child.unref();
    this.child.on('error', () => {});
    for (let i = 0; !this.isReady(); i++) {
      if (i > 600) throw new Error(`The stand-in server did not start: ${existsSync(this.log) ? readFileSync(this.log, 'utf8').slice(-2000) : 'no log'}`);
      sleep(25);
    }
  }

  get pidFile() { return path.join(this.data, 'postmaster.pid'); }

  isReady() { return existsSync(this.pidFile) && readFileSync(this.pidFile, 'utf8').split('\n')[7]?.trim() === 'ready'; }

  connect(database = 'postgres') {
    const c = new PgClient({ socketPath: path.join(this.home, '.s.PGSQL.5432'), database, user: USER });
    this.clients.push(c);
    return c;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    process.removeListener('exit', this.leave);
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeListener(s, this.interrupted);
    for (const c of this.clients) c.close();
    if (this.child?.pid && this.child.exitCode === null) {
      this.child.kill('SIGQUIT');
      for (let i = 0; i < 200 && existsSync(this.pidFile); i++) sleep(25);
    }
    rmSync(this.home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  }
}
