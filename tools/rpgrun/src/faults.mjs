import { NotInterpreted } from './memory.mjs';
import { countKey, differences, Run } from './scenario.mjs';

/**
 * Lets one SQL statement of a command fail and looks at what the program makes of it. The contract documents
 * never show these paths. For every statement that a command executes, two things must hold:
 *
 * - After a lock conflict the command is tried again and ends like the undisturbed command.
 * - After a lasting error the command either answers INTERNAL_ERROR and leaves nothing but an audit record,
 *   or it ends like the undisturbed command, because the statement was not needed for the answer.
 */
const FAULTS = {
  conflict: { code: -913, state: '57033' },
  'conflict in a trigger': { code: -723, state: '09000', cause: '57033' },
  error: { code: -901, state: '58004' },
};
const CHANGES = new Set(['insert', 'update', 'delete']);

/** Whether the statement reads or changes a table, so that another job can be in its way. */
function usesTable(sql) {
  if (CHANGES.has(sql.t) || sql.t === 'open' || sql.t === 'fetch') return true;
  const visit = (x) => !!x && typeof x === 'object' && ((x.t === 'table' && x.name?.u !== undefined && x.name.u !== 'SYSDUMMY1') || Object.entries(x).some(([k, y]) => !['type', 'resolved', 'pos', 'exec'].includes(k) && visit(y)));
  return visit(sql);
}

const at = (s) => `${s.pos.file}:${s.pos.line}`;

/** Content of every table without clock values. Numbers from sequences may have gaps, so they are replaced by their order. */
function content(session, tables) {
  const rows = session.query(tables.map((t) => `select '${t.name}' as t, to_jsonb(x)::text as r from "${t.name.toLowerCase()}" x`).join(' union all ')).map(({ t, r }) => ({ t, r: JSON.parse(r) }));
  const numbers = new Map();
  const collect = (kind, n) => { if (!numbers.has(kind)) numbers.set(kind, new Set()); numbers.get(kind).add(BigInt(n)); };
  const IDENTIFIER = /\b(NX4|AP|PO|SU|EX|HD|RF|BR|TL|RC)(\d+)\b/g;
  const isNumber = (k) => /^(journal_no|audit_no|reversal_of|first_audit_no|last_audit_no)$/.test(k);
  const kindOf = (k) => (k.includes('audit') ? 'audit' : 'journal');
  for (const { r } of rows) for (const [k, v] of Object.entries(r)) {
    if (v === null) continue;
    if (isNumber(k)) collect(kindOf(k), v);
    if (typeof v === 'string') for (const m of v.matchAll(IDENTIFIER)) collect(m[1] === 'NX4' ? 'journal' : m[1], m[2]);
  }
  const rank = new Map([...numbers].map(([kind, set]) => [kind, new Map([...set].sort((a, b) => (a < b ? -1 : 1)).map((n, i) => [n, i + 1]))]));
  const plain = (k, v) => {
    if (v === null || v === undefined) return v;
    if (/(_at|execution_ms|correlation_id|digest|fingerprint)$/.test(k)) return '-';
    if (isNumber(k)) return `#${rank.get(kindOf(k)).get(BigInt(v))}`;
    if (typeof v !== 'string') return v;
    return v.replace(IDENTIFIER, (_, p, n) => `${p}#${rank.get(p === 'NX4' ? 'journal' : p).get(BigInt(n))}`).replace(/"attempts":\d+/, '"attempts":-').replace(/"correlationId":"[^"]*"/, '"correlationId":"-"');
  };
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
    const run = new Run(contracts, session, { ...this.scenario, steps: this.scenario.steps.slice(0, this.index) });
    run.document();
    this.payload = run.resolve(this.step.payload);
    this.before = content(session, this.tables);
    session.close({ keep: true });
    this.base = session.database;
  }

  /** Executes the command with one failing statement. */
  execute(hit) {
    const session = this.engine.session({ from: this.base });
    const seen = [];
    session.machine.sql.intercept = (s) => { seen.push(s); return hit?.(s, seen) ?? null; };
    try {
      const { step } = this;
      const result = session.execute({ operation: step.operation, userId: step.actor, channel: step.channel, requestKey: step.requestKey, payload: this.payload, fault: step.fault });
      session.machine.sql.intercept = null;
      return { result, answer: answer(result), content: content(session, this.tables), seen, log: session.system.log };
    } finally {
      session.close();
    }
  }

  /** @returns {{statements: number, runs: number, findings: any[]}} */
  run() {
    const clean = this.execute();
    const findings = [];
    let runs = 0;
    // The first and the last execution of every source statement, once per fault.
    const places = new Map();
    clean.seen.forEach((s, i) => { const p = places.get(s) ?? []; places.set(s, p.length ? [p[0], i] : [i]); });
    for (const [s, executions] of places) for (const i of executions) for (const [name, status] of Object.entries(FAULTS)) {
      const sql = this.engine.parsed(s);
      if (name === 'conflict' && !usesTable(sql)) continue;
      if (name === 'conflict in a trigger' && !CHANGES.has(sql.t)) continue;
      runs++;
      let r;
      try { r = this.execute((_, seen) => (seen.length === i + 1 ? status : null)); } catch (e) {
        if (!(e instanceof NotInterpreted)) throw e;
        findings.push({ at: at(s), execution: i + 1, fault: name, problem: `stopped: ${e.message}` });
        continue;
      }
      const problem = this.judge(name, clean, r);
      if (problem.length) findings.push({ at: at(s), statement: this.engine.parsed(s).t, execution: i + 1, fault: name, problem, log: r.log.map((l) => l.text) });
    }
    this.engine.drop(this.base);
    return { operation: this.step.operation, statements: places.size, runs, findings };
  }

  judge(name, clean, r) {
    const same = [...differences(clean.answer, r.answer, 'answer'), ...changes(clean.content, r.content)];
    if (!same.length) return [];
    if (name !== 'error') return same;
    if (r.answer.key !== 'FAILED:INTERNAL_ERROR') return same;
    const left = changes(this.before, r.content, ['AUDIT_LOG']);
    const audited = (r.content.AUDIT_LOG?.length ?? 0) - (this.before.AUDIT_LOG?.length ?? 0);
    return [...left, ...(audited === 1 ? [] : [`${audited} audit records for a refused command`]), ...(r.answer.httpStatus === 500 ? [] : [`HTTP status ${r.answer.httpStatus}`])];
  }
}

/** One accepted step per operation, taken from the first scenario that has one. */
export function representatives(contracts) {
  const found = new Map();
  for (const id of contracts.ids) for (const s of contracts.scenario(id).steps) {
    if (s.repeat || s.expect.error || s.expect.replayed) continue;
    const key = s.operation === 'APPROVE' ? 'APPROVE' : `${s.operation}`;
    if (!found.has(key)) found.set(key, { scenario: id, step: s.id });
    // A command that waits for approval says little about posting.
    if (s.expect.status !== 'PENDING_APPROVAL' && found.get(key).pending) found.set(key, { scenario: id, step: s.id });
    if (found.get(key).step === s.id && s.expect.status === 'PENDING_APPROVAL') found.get(key).pending = true;
  }
  return [...found].map(([operation, x]) => ({ operation, ...x }));
}

