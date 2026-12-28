import { NotInterpreted } from './memory.mjs';
import { countKey, differences, isStub, NotImplemented, Run } from './scenario.mjs';

/**
 * Lets one SQL statement of a command fail and looks at what the program makes of it. The contract documents
 * never show these paths. For every statement that a command executes, two things must hold:
 *
 * - After a lock conflict the command is tried again and ends like the undisturbed command.
 * - After a lasting error the command either answers INTERNAL_ERROR and leaves nothing but an audit record,
 *   or it ends like the undisturbed command, because the statement was not needed for the answer.
 *
 * A command that commits on its way keeps what it has committed. When it answers FAILED, as a batch run does, the
 * same command is sent again, and the two together must end like the undisturbed command. After a lasting error an
 * outgoing transfer may also end like the sandbox fault AFTER_OUTGOING_COMMIT: SPEC section 5, "Adapter answer". The
 * order then shows what the rail answered, if it was asked.
 */
const FAULTS = {
  conflict: { code: -913, state: '57033' },
  'conflict in a trigger': { code: -723, state: '09000', cause: '57033' },
  error: { code: -901, state: '58004' },
};
const CHANGES = new Set(['insert', 'update', 'delete']);

const ATTRIBUTES = new Set(['type', 'resolved', 'pos', 'exec']);

/** Whether another job can be in the way of the statement: it reads or changes a table, and not at UR, which waits for no row. */
function canConflict(sql) {
  if (sql.q?.isolation === 'UR') return false;
  const visit = (x) => !!x && typeof x === 'object' && ((x.t === 'table' && x.name?.u !== undefined && x.name.u !== 'SYSDUMMY1') || Object.entries(x).some(([k, y]) => !ATTRIBUTES.has(k) && visit(y)));
  return CHANGES.has(sql.t) || sql.t === 'open' || sql.t === 'fetch' || visit(sql);
}

const at = (s) => `${s.pos.file}:${s.pos.line}`;

const IDENTIFIER = /\b(NX4|AP|PO|SU|EX|HD|RF|BR|TL|RC)(\d+)\b/g;
const NUMBER = /(^|_)(journal_no|audit_no)$|^reversal_of$/;
const VARIABLE = /(_at|execution_ms|correlation_id|digest|fingerprint|attempt_count)$/;

/** Content of every table without clock values. Numbers from sequences may have gaps, so they are replaced by their order. */
function content(session, tables) {
  const rows = session.query(tables.map((t) => `select '${t.name}' as t, to_jsonb(x)::text as r from "${t.name.toLowerCase()}" x`).join(' union all ')).map(({ t, r }) => ({ t, r: JSON.parse(r) }));
  const numbers = new Map();
  const collect = (kind, n) => { if (!numbers.has(kind)) numbers.set(kind, new Set()); numbers.get(kind).add(BigInt(n)); };
  const kindOf = (k) => (k.includes('audit') ? 'audit' : 'journal');
  for (const { r } of rows) for (const [k, v] of Object.entries(r)) {
    if (v === null) continue;
    if (NUMBER.test(k)) collect(kindOf(k), v);
    if (typeof v === 'string') for (const m of v.matchAll(IDENTIFIER)) collect(m[1] === 'NX4' ? 'journal' : m[1], m[2]);
  }
  const rank = new Map([...numbers].map(([kind, set]) => [kind, new Map([...set].sort((a, b) => (a < b ? -1 : 1)).map((n, i) => [n, i + 1]))]));
  const plain = (k, v) => {
    // By design a command does not fail when only the digest of its audit record cannot be computed.
    if (k === 'payload_digest') return '-';
    if (v === null) return v;
    if (VARIABLE.test(k)) return '-';
    if (NUMBER.test(k)) return `#${rank.get(kindOf(k)).get(BigInt(v))}`;
    if (typeof v !== 'string') return v;
    return v.replace(IDENTIFIER, (_, p, n) => `${p}#${rank.get(p === 'NX4' ? 'journal' : p).get(BigInt(n))}`).replace(/"attempts":\d+/, '"attempts":-').replace(/"correlationId":"[^"]*"/, '"correlationId":"-"').replace(/("step":"AUDIT_SEAL",.*?"itemCount":)\d+/, '$1"-"');
  };
  // The seal also counts the audit record of a failed attempt.
  for (const { r } of rows) if (r.step_name === 'AUDIT_SEAL') r.item_count = '-';
  const out = {};
  for (const { t, r } of rows) (out[t] ??= []).push(JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(k, v)]))));
  for (const t of Object.keys(out)) out[t].sort();
  return out;
}

/** Tables whose content differs, with the rows that were added and removed. */
function changes(before, after, ignore = []) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((t) => !ignore.includes(t)).flatMap((t) => {
    const [a, b] = [before[t] ?? [], after[t] ?? []];
    const count = (list, x) => list.filter((y) => y === x).length;
    const extra = [...new Set(b)].filter((x) => count(b, x) > count(a, x));
    const missing = [...new Set(a)].filter((x) => count(a, x) > count(b, x));
    return extra.length || missing.length ? [`${t}: ${[...extra.map((x) => `+${x}`), ...missing.map((x) => `-${x}`)].join(' ').slice(0, 300)}`] : [];
  });
}

/** The same tables with the adapter messages of another content. Orders have the same numbers in both. */
function withAnswers(content, other) {
  const answers = new Map((other.PAYMENT_ORDER ?? []).map((r) => JSON.parse(r)).map((o) => [o.order_id, o.adapter_message]));
  return { ...content, ...(content.PAYMENT_ORDER && { PAYMENT_ORDER: content.PAYMENT_ORDER.map((r) => JSON.parse(r)).map((o) => JSON.stringify({ ...o, adapter_message: answers.get(o.order_id) ?? null })).sort() }) };
}

/** What a caller sees, without identifiers. */
const answer = (r) => ({ httpStatus: r.httpStatus, key: countKey(r.envelope), reference: r.envelope.reference !== null, approvalId: r.envelope.approvalId !== null, result: Object.keys(r.envelope.result ?? {}).sort() });

/** One command of a scenario with the state before it. */
export class FaultRun {
  constructor(engine, contracts, { scenario, step }) {
    this.engine = engine;
    this.tables = engine.project.model.objects.filter((o) => o.kind === 'table');
    this.scenario = contracts.scenario(scenario);
    this.index = this.scenario.steps.findIndex((s) => s.id === step);
    this.step = this.scenario.steps[this.index];
    const session = engine.session();
    let done = false;
    try {
      const run = new Run(contracts, session, { ...this.scenario, steps: this.scenario.steps.slice(0, this.index) });
      run.document();
      this.payload = run.resolve(this.step.payload);
      this.before = content(session, this.tables);
      this.base = session.database;
      done = true;
    } finally { session.close({ keep: done }); }
  }

  /** Executes the command with one failing statement or with a sandbox fault. */
  execute(hit, fault = this.step.fault) {
    const session = this.engine.session({ from: this.base });
    const seen = [];
    session.machine.sql.intercept = (s) => { seen.push(s); return hit?.(s, seen) ?? null; };
    try {
      const send = () => {
        const { step } = this;
        const result = session.execute({ operation: step.operation, userId: step.actor, channel: step.channel, requestKey: step.requestKey, payload: this.payload, fault });
        session.machine.sql.intercept = null;
        return { stub: isStub(result.envelope), answer: answer(result), content: content(session, this.tables) };
      };
      const first = send();
      return { ...first, seen, repeated: hit && this.stepwise && first.answer.key.startsWith('FAILED') ? send() : null };
    } finally {
      session.close();
    }
  }

  /** @returns {{statements: number, runs: number, findings: {at: string, statement: string, execution: number, fault: string, problem: string[]}[]}} */
  run() {
    try {
      const clean = this.execute();
      if (clean.stub) throw new NotImplemented(`${this.step.id}: ${this.step.operation}`);
      return this.disturb(clean);
    } finally { this.close(); }
  }

  close() { this.engine.drop(this.base); }

  /** @param {string[]} [kinds] the faults to cause, by default all */
  disturb(clean, kinds = Object.keys(FAULTS)) {
    this.stepwise = clean.seen.filter((s) => this.engine.parsed(s).t === 'commit').length > 1;
    this.interrupted = this.stepwise ? this.execute(null, 'AFTER_OUTGOING_COMMIT') : null;
    const findings = [];
    let runs = 0;
    // The first and the last execution of every source statement, once per fault.
    const places = new Map();
    clean.seen.forEach((s, i) => { places.set(s, places.has(s) ? [places.get(s)[0], i] : [i]); });
    for (const [s, executions] of places) {
      const sql = this.engine.parsed(s);
      const faults = kinds.filter((f) => (f === 'conflict' ? canConflict(sql) : f === 'error' || CHANGES.has(sql.t)));
      for (const i of executions) for (const fault of faults) {
        runs++;
        const problem = this.outcome(fault, i, clean);
        if (problem.length) findings.push({ at: at(s), statement: sql.t, execution: i + 1, fault, problem });
      }
    }
    return { statements: places.size, runs, findings };
  }

  outcome(fault, i, clean) {
    try { return this.judge(fault, clean, this.execute((_, seen) => (seen.length === i + 1 ? FAULTS[fault] : null))); } catch (e) {
      if (e instanceof NotInterpreted) return [`stopped: ${e.message}`];
      throw e;
    }
  }

  judge(name, clean, r) {
    const against = (x) => [...differences(x.answer, r.answer, 'answer'), ...changes(x.content, r.content)];
    const same = against(clean);
    if (!same.length || name !== 'error') return same;
    const { interrupted } = this;
    if (interrupted && [interrupted, { ...interrupted, content: withAnswers(interrupted.content, clean.content) }].some((x) => !against(x).length)) return [];
    const audited = (x) => (x.AUDIT_LOG?.length ?? 0) - (this.before.AUDIT_LOG?.length ?? 0);
    const records = (x, n) => (audited(x) === n ? [] : [`${audited(x)} audit records instead of ${n}`]);
    if (r.repeated) {
      const { answer: again, content: after } = r.repeated;
      return [...differences(clean.answer, again, 'second answer'), ...changes(clean.content, after, ['AUDIT_LOG', 'AUDIT_SEAL']), ...records(after, 2)];
    }
    if (r.answer.key !== 'FAILED:INTERNAL_ERROR') return same;
    const left = changes(this.before, r.content, ['AUDIT_LOG']);
    return [...left, ...records(r.content, 1), ...(r.answer.httpStatus === 500 ? [] : [`HTTP status ${r.answer.httpStatus}`])];
  }
}

/**
 * One accepted step per operation and, as each kind has steps of its own, per kind of batch. It is taken from the first scenario
 * that has one. A step that posts is preferred to one that waits for approval.
 */
export function representatives(contracts) {
  const found = new Map();
  for (const scenario of contracts.ids) for (const s of contracts.scenario(scenario).steps) {
    if (s.repeat || s.expect.error || s.expect.replayed) continue;
    const waits = s.expect.status === 'PENDING_APPROVAL';
    const kind = s.operation === 'BATCH_RUN' ? s.payload.kind : null;
    const key = kind ? `${s.operation} ${kind}` : s.operation;
    const known = found.get(key);
    if (!known || (known.waits && !waits)) found.set(key, { operation: s.operation, kind, scenario, step: s.id, waits });
  }
  return [...found.values()];
}
