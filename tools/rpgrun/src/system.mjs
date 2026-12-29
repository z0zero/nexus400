import { createHash } from 'node:crypto';
import { RpgError } from '../../rpgcheck/src/rpg/decimal.mjs';
import { ccsidOf, load, NotInterpreted, Ref, save } from './memory.mjs';
import { decode, encode, Text } from './text.mjs';

const field = (r) => decode(new Text(r.bytes(), ccsidOf(r.t))).trimEnd();

/**
 * The parts of IBM i that the interpreted modules call. Everything that is not listed stops the run.
 */
export class SystemStandIn {
  /** @param {{library: string, areas?: Record<string, string>}} options areas are the data areas of the program library */
  constructor({ library, areas = {} }) {
    this.library = library;
    this.areas = new Map(Object.entries(areas));
    this.locks = new Map();
    this.hashes = new Map();
    this.log = [];
    // Messages to queues, sent with SNDMSG.
    this.sent = [];
    this.waited = 0;
  }

  /** What the Machine asks its host for. */
  host() {
    return {
      job: { library: this.library, name: 'RPGRUN', user: 'STANDIN', number: '000001' },
      programs: {
        QMHSNDPM: (args, machine, frame) => this.sendMessage(args, frame),
        QCMDEXC: (args) => this.runCommand(args),
        QC3CRTAX: (args) => this.createHashContext(args),
        QC3CALHA: (args) => this.addToHash(args),
        QC3DESAX: (args) => this.destroyHashContext(args),
      },
      // Waiting has no effect on a single job, so the time is only counted.
      procedures: { usleep: ([micros]) => { this.waited += Number(micros.v); return { k: 'n', v: 0n, s: 0, d: 10, int: true }; } },
      dataArea: (name) => this.areas.get(this.inLibrary(name)) ?? null,
      caught: (x) => this.log.push({ type: 'MONITOR', text: `${x.status}${x.percolated ? ` from ${x.percolated}` : ''} ${x.message}`, pos: x.at }),
    };
  }

  /** QMHSNDPM: a diagnostic goes to the job log, an escape message ends the procedures above its target. */
  sendMessage(args, frame) {
    // The data has the length that the caller names, whatever the prototype declares.
    const text = (i, length) => decode(new Text(args[i].bytes(length), ccsidOf(args[i].t))).trimEnd();
    const [id, data, type, entry] = [text(0), text(2, Number(load(args[3]).v)), text(4), text(5)];
    if (type === '*DIAG' || type === '*INFO') { this.log.push({ type, text: data, ...(id && { id }) }); return; }
    if (type !== '*ESCAPE') throw new NotInterpreted(`Message type ${type} is outside the interpreted subset`);
    const base = entry === '*' ? frame.depth : entry === '*PGMBDY' ? 1 : null;
    if (base === null) throw new NotInterpreted(`Call stack entry ${entry} is outside the interpreted subset`);
    this.log.push({ type, text: `${id} ${data}` });
    throw Object.assign(new RpgError(9999, `${id} ${data}`), { target: base - Number(load(args[6]).v), escape: id });
  }

  /** Cryptographic Services APIs, only SHA-256 over several calls. Create Algorithm Context, format ALGD0500. */
  createHashContext([algorithm, format, token, apiError]) {
    if (field(format) !== 'ALGD0500' || load(algorithm).v !== 3n || load(apiError.sub('PROVIDED')).v !== 0n) throw new NotInterpreted('This use of QC3CRTAX is outside the interpreted subset');
    const name = `HASH${String(this.hashes.size + 1).padStart(4, '0')}`;
    this.hashes.set(name, createHash('sha256'));
    save(token, encode(name));
  }

  /** Calculate Hash with data format DATA0100 and algorithm format ALGD0100. The last call returns the digest. */
  addToHash([data, length, dataFormat, algorithm, format, , , digest]) {
    if (field(dataFormat) !== 'DATA0100' || field(format) !== 'ALGD0100') throw new NotInterpreted('This use of QC3CALHA is outside the interpreted subset');
    const name = field(new Ref(algorithm.m, algorithm.at, { b: 'char', len: 8 }, algorithm.end));
    const last = algorithm.bytes()[8] === encode('1').b[0];
    const hash = this.hashes.get(name);
    if (!hash) throw new RpgError(202, `QC3CALHA has no context ${name}`);
    hash.update(data.bytes(Number(load(length).v)));
    if (!last) return;
    hash.digest().copy(digest.bytes());
    this.hashes.set(name, createHash('sha256'));
  }

  destroyHashContext([token]) {
    if (!this.hashes.delete(field(token))) throw new RpgError(202, `QC3DESAX has no context ${field(token)}`);
  }

  /** The library list finds the objects of the program library. */
  inLibrary(name) { const [library, object] = name.split('/'); return object && [this.library, '*LIBL'].includes(library) ? object : name; }

  /** QCMDEXC for the commands that the modules use. A command that fails ends the call with status 202. */
  runCommand(args) {
    const command = decode(new Text(args[0].bytes(Number(load(args[1]).v / 100000n)), 'job')).trim().replace(/^QSYS\//i, '');
    const delay = /^DLYJOB\s+DLY\((\d+)\)$/i.exec(command);
    if (delay) { this.waited += Number(delay[1]) * 1_000_000; return; }
    const change = /^CHGDTAARA\s+DTAARA\((\S+)\s+\*ALL\)\s+VALUE\('([^']*)'\)$/i.exec(command);
    if (change) { this.changeArea(this.inLibrary(change[1]), change[2]); return; }
    const message = /^SNDMSG\s+MSG\('([^']*)'\)\s+TOMSGQ\((\S+)\)$/i.exec(command);
    if (message) { this.sent.push({ queue: this.inLibrary(message[2]), text: message[1] }); return; }
    const lock = /^(ALCOBJ|DLCOBJ)\s+OBJ\(\((\S+)\s+\*DTAARA\s+\*(?:EXCLRD|SHRRD)\)\)(?:\s+WAIT\(\d+\))?$/i.exec(command);
    if (!lock) throw new NotInterpreted(`Command ${command} is outside the interpreted subset`);
    this.allocate(lock[1].toUpperCase(), this.inLibrary(lock[2]));
  }

  changeArea(area, value) {
    const length = this.areas.get(area)?.length;
    if (length === undefined || value.length > length) throw new RpgError(202, `CHGDTAARA failed for data area ${area}`);
    this.areas.set(area, value.padEnd(length));
  }

  /** One job never waits for its own lock. A lock is held until it was released as often as it was taken. */
  allocate(command, area) {
    const held = this.locks.get(area) ?? 0;
    if (!this.areas.has(area) || (command === 'DLCOBJ' && !held)) throw new RpgError(202, `${command} failed for data area ${area}`);
    this.locks.set(area, held + (command === 'ALCOBJ' ? 1 : -1));
  }
}
