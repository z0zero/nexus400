import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseCl } from '../../rpgcheck/src/cl/parser.mjs';
import { Diagnostics } from '../../rpgcheck/src/diag.mjs';
import { loadConfig, Project } from '../../rpgcheck/src/project.mjs';
import { num } from '../../rpgcheck/src/rpg/decimal.mjs';
import { Machine } from './machine.mjs';
import { clear, load, NotInterpreted, save } from './memory.mjs';
import { SqlRuntime } from './sql/runtime.mjs';
import { install } from './sql/schema.mjs';
import { SystemStandIn } from './system.mjs';
import { decode, encode, Text } from './text.mjs';

const TEMPLATE = 'nx_template';
const LIBRARY = 'NEXUS400';
const GATE = 'nxcmd.pgm.sqlrpgle';
const FAULT_AREA = 'NXFAULT';
const OUTSIDE_GATE = /(^|\/)(screen|spike|tests)\//;
const SCENARIO_TESTS = /(^|\/)tests\/scenario\//;
const TEST_DATA = 'nxfixt.sql';

/** The data areas that the CL programs create, blank as CRTDTAARA leaves them. The other commands are not checked here. */
function dataAreas(project) {
  const all = (commands) => commands.flatMap((c) => [c, ...all(c.parms.flatMap((p) => (p.command ? [p.command] : [])))]);
  const value = (c, kw) => c.parms.find((p) => p.kw === kw)?.values[0].v;
  const commands = project.of('.clle').flatMap((f) => parseCl(project.text(f), project.rel(f), new Diagnostics()).commands);
  return Object.fromEntries(all(commands).filter((c) => c.name === 'CRTDTAARA').map((c) => {
    if (value(c, 'TYPE') !== '*CHAR' || value(c, 'VALUE') !== undefined) throw new NotInterpreted(`This form of CRTDTAARA at ${c.pos.file}:${c.pos.line}`);
    return [value(c, 'DTAARA').split('/').at(-1), ' '.repeat(Number(value(c, 'LEN')))];
  }));
}

/** The sources of native/ibmi and a database that holds their schema and seeds. */
export class Engine {
  /**
   * @param {{root: string, server: import('./pg/server.mjs').PgServer, tests?: boolean, callers?: string[]}} options
   *   root is native/ibmi of a source tree; tests adds the programs and the data of its scenario tests; callers names
   *   source files of programs that call the gate, and of modules bound to them
   */
  constructor({ root, server, tests = false, callers = [] }) {
    if (!existsSync(path.join(root, 'qrpglesrc', GATE))) throw new Error(`${root} does not hold the native sources`);
    this.server = server;
    const diags = new Diagnostics();
    const { config, allow } = loadConfig(root);
    this.project = new Project({ root, diags, config, contracts: null });
    this.project.loadSql();
    this.project.loadDisplayFiles();
    this.project.loadRpg();
    diags.applyAllowList(allow, '.static-allow.json');
    const errors = diags.items.filter((d) => d.severity === 'error' && !d.suppressed);
    if (errors.length) throw new Error(`The sources have static errors, so they are not interpreted:\n${errors.slice(0, 20).map((d) => `${d.file}:${d.line}:${d.col} ${d.rule} ${d.message}`).join('\n')}`);
    this.modules = this.project.modules.filter((m) => (tests && SCENARIO_TESTS.test(m.file)) || callers.some((f) => m.file.endsWith(`/${f}`)) || (!OUTSIDE_GATE.test(m.file) && (!m.program || m.file.endsWith(GATE))));
    this.areas = dataAreas(this.project);
    this.admin = server.connect();
    this.admin.script(`create database ${TEMPLATE} template template0`);
    const client = server.connect(TEMPLATE);
    install(client, this.project.model, tests ? [TEST_DATA] : []);
    client.close();
    this.sessions = 0;
  }

  /**
   * A fresh database and a job that has not run a command yet.
   * @param {{trace?: (entry: any) => void, from?: string, database?: string}} [options] from is the database to copy,
   *   by default the seed; database is the one of another job, which both then use
   */
  session(options) { return new Session(this, options); }

  /** The connections to the source may need a moment to end. */
  copy(from, to) {
    for (let i = 0; ; i++) {
      try { this.admin.script(`create database ${to} template ${from}`); return; } catch (e) {
        if (e.code !== '55006' || i > 100) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
  }

  /** The parsed form of an EXEC SQL statement. */
  parsed(statement) {
    this.statements ??= new Map(this.modules.flatMap((m) => (m.env.embedded?.statements ?? []).map((i) => [i.stmt, i.sql])));
    return this.statements.get(statement);
  }

  drop(database) { this.admin.script(`drop database ${database} with (force)`); }
}

/**
 * One job on one database. The gate and a program that calls it run in two activation groups, as NXBUILD creates them.
 * Each has its own storage and its own commitment definition, which is a connection here.
 */
export class Session {
  constructor(engine, { trace, from = TEMPLATE, database } = {}) {
    this.engine = engine;
    this.database = database ?? `run_${++engine.sessions}`;
    this.guest = database !== undefined;
    if (!this.guest) engine.copy(from, this.database);
    this.trace = trace;
    this.system = new SystemStandIn({ library: LIBRARY, areas: engine.areas });
    ({ client: this.client, machine: this.machine } = this.activationGroup());
    this.gate = this.machine.main(GATE);
  }

  activationGroup(programs = {}) {
    const { engine, trace } = this;
    const client = engine.server.connect(this.database);
    const host = this.system.host();
    const machine = new Machine(engine.modules, { ...host, programs: { ...host.programs, ...programs }, sql: (m) => new SqlRuntime(m, { model: engine.project.model, client, trace }) });
    return { client, machine };
  }

  /** The activation group of the programs that call the gate, for `callProgram`. */
  get caller() {
    if (this.callerGroup) return this.callerGroup;
    this.callerGroup = this.activationGroup({ NXCMD: (args) => this.machine.invoke(this.gate.module, this.gate.proc, args, null) });
    // The caller goes on only after the gate, so a wait of the gate for a row of the caller has to end as a lock conflict.
    this.client.script("set lock_timeout = '1s'");
    return this.callerGroup;
  }

  /**
   * Calls the command gate as procedure NX_COMMAND does, PARAMETER STYLE GENERAL WITH NULLS.
   * @param {{operation: string, channel: string, userId: string, requestKey: string|null, payload: any, language?: string, correlationId?: string, fault?: string}} command
   * @returns {{httpStatus: number, envelope: any}}
   */
  execute({ operation, channel, userId, requestKey, payload, language = 'en', correlationId, fault }) {
    this.system.areas.set(FAULT_AREA, (fault ?? '').padEnd(this.engine.areas[FAULT_AREA].length));
    const values = [operation, channel, userId, requestKey, correlationId, language, typeof payload === 'string' ? payload : JSON.stringify(payload)];
    const { args } = this.machine.enter(this.gate, (p) => {
      const nulls = p[9];
      values.forEach((v, i) => {
        save(nulls.element(i + 1), num(v === undefined || v === null ? -1n : 0n, 0, 5, true));
        if (v === undefined || v === null) return;
        if (p[i].t.b !== 'ds') { this.pass(p[i], v); return; }
        const text = encode(v, 'utf8');
        if (text.length > p[i].sub('DATA').t.len) throw new Error('The payload is longer than the CLOB parameter');
        save(p[i].sub('LENGTH'), num(BigInt(text.length), 0, 10, true));
        text.b.copy(p[i].sub('DATA').bytes());
      });
      save(nulls.element(8), num(-1n, 0, 5, true));
      save(nulls.element(9), num(-1n, 0, 5, true));
      clear(p[7]);
    });
    const [envelope, status, nulls] = args.slice(7);
    if (load(nulls.element(8)).v < 0n || load(nulls.element(9)).v < 0n) throw new NotInterpreted('NXCMD returned a null envelope or status');
    const text = decode(new Text(envelope.sub('DATA').bytes().subarray(0, Number(load(envelope.sub('LENGTH')).v)), 'utf8'));
    return { httpStatus: Number(load(status).v), envelope: JSON.parse(text) };
  }

  /**
   * Calls a program as CL does, with a fixed-length character value for each parameter.
   * @returns {string[]} the parameters after the call, without trailing blanks
   */
  callProgram(file, values) {
    const { machine } = this.caller;
    const { args } = machine.enter(machine.main(file), (p) => {
      if (p.length !== values.length || p.some((r) => r.t.b !== 'char')) throw new Error(`${file} does not take ${values.length} character parameters`);
      values.forEach((v, i) => this.pass(p[i], v.padEnd(p[i].t.len)));
    });
    return args.map((r) => decode(load(r)).trimEnd());
  }

  /** Db2 refuses an argument that does not fit the parameter, SQLSTATE 22001. */
  pass(r, v) {
    const s = encode(v);
    if (s.length > r.t.len) throw new Error(`'${v}' does not fit varchar(${r.t.len})`);
    save(r, s);
  }

  /** Rows of a query as objects. The state is read after the command ended, in its own transaction. */
  query(sql) {
    const { rows, cols } = this.client.run(sql);
    this.client.script('rollback');
    return rows.map((r) => Object.fromEntries(cols.map((c, i) => [c.name, r[i]])));
  }

  /** Ends the job. Its database stays for `session({from})` when it is kept. */
  close({ keep = false } = {}) {
    this.callerGroup?.client.close();
    this.client.close();
    if (!keep && !this.guest) this.engine.drop(this.database);
  }
}
