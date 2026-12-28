import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';

/** An error answer of the server. `code` is the PostgreSQL SQLSTATE. */
export class PgError extends Error {
  constructor(e, sql) { super(e.message); Object.assign(this, e, { sql: sql?.slice(0, 600) }); this.message = e.message; }
}

/** A connection whose calls return when the server has answered. */
export class PgClient {
  /** @param {{socketPath: string, database: string, user: string, patience?: number}} options patience in milliseconds */
  constructor({ socketPath, database, user, patience = 60_000 }) {
    this.patience = patience;
    this.signal = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { port: port2, signal: this.signal.buffer, socketPath, database, user }, transferList: [port2] });
    this.worker.unref();
    this.port.unref();
    this.wait('connect');
  }

  wait(sql) {
    // The wake-up call of the previous answer can arrive late, so only the value of the signal counts.
    const end = performance.now() + this.patience;
    while (Atomics.load(this.signal, 0) === 0) {
      if (Atomics.wait(this.signal, 0, 0, Math.max(end - performance.now(), 0)) === 'timed-out') throw new Error(`The stand-in database did not answer within ${this.patience} ms: ${sql}`);
    }
    Atomics.store(this.signal, 0, 0);
    const answer = receiveMessageOnPort(this.port).message;
    if (answer.error) throw new PgError(answer.error, sql);
    return answer;
  }

  ask(request) { this.port.postMessage(request); return this.wait(request.sql); }

  /** One statement inside the open transaction; the first one starts it. Values travel as text, null as null. */
  run(sql, params = []) { return this.ask({ op: 'run', sql, params }); }

  /** Several statements without values, each script in its own transaction unless it says otherwise. */
  script(sql) { return this.ask({ op: 'script', sql }); }

  close() { this.port.postMessage({ op: 'end' }); }
}
