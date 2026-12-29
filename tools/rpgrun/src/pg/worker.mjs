import net from 'node:net';
import { workerData } from 'node:worker_threads';

/**
 * One PostgreSQL connection in its own thread, over the frontend/backend protocol 3.0
 * (https://www.postgresql.org/docs/16/protocol-message-formats.html). The interpreter waits for each answer,
 * so the RPG program runs statement by statement without becoming asynchronous.
 */
const { port, signal, socketPath, database, user } = workerData;
const wake = new Int32Array(signal);

const socket = net.connect(socketPath);
let pending = Buffer.alloc(0);
let current = null;
let state = 'I';
const prepared = new Map();
let lastName = 0;
let fresh = [];

const answer = (value) => { port.postMessage(value); Atomics.store(wake, 0, 1); Atomics.notify(wake, 0); };

function message(type, ...parts) {
  const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(`${p}\0`) : p)));
  const head = Buffer.alloc(5);
  head.write(type, 0, 'latin1');
  head.writeUInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

const int16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const SYNC = message('S');

/** Messages that prepare a statement once, bind the values as text and run it. */
function execute(sql, params, describe) {
  const out = [];
  let name = prepared.get(sql);
  if (!name) {
    name = `s${++lastName}`;
    prepared.set(sql, name);
    fresh.push(sql);
    out.push(message('P', name, sql, int16(0)));
  }
  const values = params.flatMap((p) => { if (p === null) return [int32(-1)]; const b = Buffer.from(p, 'utf8'); return [int32(b.length), b]; });
  out.push(message('B', '', name, int16(0), int16(params.length), ...values, int16(0)));
  if (describe) out.push(message('D', Buffer.from('P'), ''));
  out.push(message('E', '', int32(0)));
  return out;
}

const start = (request, messages) => {
  current = { request, rows: [], cols: null, tag: null, error: null };
  socket.write(Buffer.concat(messages));
};

/**
 * Every statement runs under a savepoint, because a failed statement leaves a Db2 transaction open and
 * would end a PostgreSQL one.
 */
function run({ sql, params }) {
  fresh = [];
  const before = state === 'I' ? execute('begin', []) : [];
  start('run', [...before, ...execute('savepoint statement', []), ...execute(sql, params, true), ...execute('release savepoint statement', []), SYNC]);
}

const commands = {
  run,
  script: ({ sql }) => start('script', [message('Q', sql)]),
  end: () => { socket.end(message('X')); },
};
port.on('message', (request) => commands[request.op](request));

function rowOf(b) {
  const n = b.readInt16BE(0);
  const out = [];
  let at = 2;
  for (let i = 0; i < n; i++) {
    const length = b.readInt32BE(at);
    at += 4;
    out.push(length < 0 ? null : b.toString('utf8', at, at + length));
    if (length > 0) at += length;
  }
  return out;
}

function columnsOf(b) {
  const n = b.readInt16BE(0);
  const out = [];
  let at = 2;
  for (let i = 0; i < n; i++) {
    const end = b.indexOf(0, at);
    out.push({ name: b.toString('utf8', at, end), oid: b.readInt32BE(end + 7) });
    at = end + 19;
  }
  return out;
}

function errorOf(b) {
  const e = {};
  let at = 0;
  while (b[at]) { const end = b.indexOf(0, at + 1); e[String.fromCharCode(b[at])] = b.toString('utf8', at + 1, end); at = end + 1; }
  return { code: e.C, message: e.M, detail: e.D ?? null, constraint: e.n ?? null, where: e.W ?? null, position: e.P ?? null };
}

const OWN = /^(BEGIN|SAVEPOINT|RELEASE)$/;

function ready(status) {
  state = status;
  if (!current) { answer({ ready: true }); return; }
  const { request, rows, cols, tag, error } = current;
  if (request === 'recover') { const { result } = current; current = null; answer(result); return; }
  if (request === 'run' && error) {
    // The server skipped everything after the error, so new statements may have no prepared form.
    for (const sql of fresh) prepared.delete(sql);
    const result = { error };
    if (state === 'E') { start('recover', [message('Q', 'rollback to savepoint statement; release savepoint statement')]); current.result = result; return; }
    current = null;
    answer(result);
    return;
  }
  current = null;
  answer(error ? { error } : { rows, cols, tag });
}

function receive(type, b) {
  switch (type) {
    case 'R': if (b.readInt32BE(0) !== 0) answer({ error: { code: '28000', message: 'The stand-in server asks for a password; it must trust its private socket' } }); break;
    case 'T': current.cols = columnsOf(b); break;
    case 'D': current.rows.push(rowOf(b)); break;
    case 'C': { const tag = b.toString('latin1', 0, b.length - 1); if (current.request === 'script' || !OWN.test(tag)) current.tag = tag; break; }
    case 'E': if (current) current.error ??= errorOf(b); else answer({ error: errorOf(b) }); break;
    case 'Z': ready(String.fromCharCode(b[0])); break;
    default: // ParseComplete, BindComplete, NoData, notices and parameter reports carry nothing needed here
  }
}

socket.on('data', (chunk) => {
  pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
  let at = 0;
  while (pending.length - at >= 5) {
    const size = pending.readUInt32BE(at + 1) + 1;
    if (pending.length - at < size) break;
    receive(String.fromCharCode(pending[at]), pending.subarray(at + 5, at + size));
    at += size;
  }
  pending = pending.subarray(at);
});
socket.on('error', (e) => answer({ error: { code: '08006', message: e.message } }));
socket.on('close', () => port.close());
socket.on('connect', () => {
  const body = Buffer.concat([int32(196608), ...['user', user, 'database', database, 'client_encoding', 'UTF8', 'application_name', 'rpgrun'].map((s) => Buffer.from(`${s}\0`)), Buffer.from([0])]);
  socket.write(Buffer.concat([int32(body.length + 4), body]));
});
