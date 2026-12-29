import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { NotInterpreted } from './memory.mjs';
import { sortedJson, State } from './state.mjs';

const UNSUPPORTED = 'NATIVE_OPERATION_UNSUPPORTED';
const PLACEHOLDER = /\$\{([^.}]+)\.([^}]+)\}/g;
const MAX_DIFFERENCES = 40;
const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** STATUS:replayed for a replay, STATUS:SYMBOL for an error, STATUS otherwise. */
export const countKey = (r) => (r.replayed ? `${r.status}:replayed` : r.error ? `${r.status}:${r.error.symbol}` : r.status);

/** The answer of an operation that is not implemented yet. */
export const isStub = (envelope) => envelope.error?.symbol === UNSUPPORTED;

/** Places where two JSON values differ. */
export function differences(expected, actual, at = '') {
  const plain = (v) => v === null || typeof v !== 'object';
  if (plain(expected) || plain(actual) || Array.isArray(expected) !== Array.isArray(actual)) return expected === actual ? [] : [`${at}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].flatMap((k) => differences(expected[k], actual[k], at ? `${at}.${k}` : k));
}

/** Whole numbers arrive as text. */
const whole = (row, ...names) => Object.fromEntries(names.map((n) => [n, row[n] === null ? null : Number(row[n])]));

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** Compact JSON with sorted keys and without null values, as SPEC sections 4 and 8 digest it. */
function compactJson(value) {
  const present = (v) => (Array.isArray(v) ? v.map(present) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, present(x)])) : v);
  return sortedJson(present(value), ',', ':');
}

/** False when a name or a text holds half of a surrogate pair. Such a payload is refused and has no digest. */
const hasUtf8Form = (value) => (typeof value === 'string' ? value.isWellFormed() : !value || typeof value !== 'object' || Object.entries(value).every(([name, item]) => name.isWellFormed() && hasUtf8Form(item)));

/** The operation is a stub in this source tree, so the scenario says nothing about the program. */
export class NotImplemented extends Error {}

/** A step refers to a value that an earlier step did not return. */
class MissingValue extends Error {}

/** Contract scenarios and their expected documents. */
export class Contracts {
  /** @param {string} dir the contracts directory */
  constructor(dir) {
    this.dir = dir;
    this.ids = readdirSync(path.join(dir, 'fixtures/scenarios')).filter((f) => /^SC-.*\.json$/.test(f)).map((f) => f.slice(0, -5)).sort();
    this.http = new Map(load(path.join(dir, 'catalog/errors.json')).errors.map((e) => [e.symbol, e]));
    const schema = load(path.join(dir, 'schema/command-result.schema.json'));
    this.members = { all: Object.keys(schema.properties), required: schema.required };
  }

  /** Scenarios by identifier or by its start, such as SC-001. */
  select(wanted) {
    if (!wanted.length) return this.ids;
    return wanted.flatMap((w) => { const found = this.ids.filter((id) => id === w || id.startsWith(`${w}-`)); if (!found.length) throw new RangeError(`There is no scenario ${w}`); return found; });
  }

  scenario(id) { return load(path.join(this.dir, 'fixtures/scenarios', `${id}.json`)); }
  expected(id) { return load(path.join(this.dir, 'fixtures/expected', `${id}.json`)); }
}

/**
 * What CL program NXRESET does with a business date. SPEC section 11: only the open business day moves, and its previous
 * date becomes the business day before it.
 */
export function openDay(session, businessDate) {
  session.client.script(`update "business_day" set "business_date" = '${businessDate}', "previous_date" = (
    select max(later - gap) from (select "holiday_date" from "holiday" union all select date '${businessDate}') as l(later), (values (1), (3)) as g(gap)
     where later <= '${businessDate}' and extract(isodow from later - gap) < 6 and later - gap not in (select "holiday_date" from "holiday")
       and extract(isodow from date '${businessDate}') < 6 and date '${businessDate}' not in (select "holiday_date" from "holiday"))`);
}

/** The steps of one scenario in a session. */
export class Run {
  constructor(contracts, session, scenario) {
    this.contracts = contracts;
    this.session = session;
    this.scenario = scenario;
    this.results = new Map();
    this.problems = [];
    this.commands = [];
  }

  seedOverrides({ businessDate } = {}) {
    if (businessDate) openDay(this.session, businessDate);
  }

  document() {
    this.seedOverrides(this.scenario.seedOverrides);
    this.state = new State(this.session);
    const steps = this.scenario.steps.map((s) => this.step(s));
    this.checkAudit();
    this.checkSeals();
    return { scenario: this.scenario.id, steps, ...this.state.document() };
  }

  step(step) {
    const outcomes = [];
    const payload = this.resolve(step.payload);
    for (let n = 1; n <= (step.repeat ?? 1); n++) {
      const requestKey = step.repeat && step.distinctKeys ? `${step.requestKey}-${n}` : step.requestKey;
      const { httpStatus, envelope } = this.session.execute({ operation: step.operation, userId: step.actor, channel: step.channel, requestKey, payload, fault: step.fault });
      if (isStub(envelope)) throw new NotImplemented(`${step.id}: ${step.operation}`);
      this.checkEnvelope(step, httpStatus, envelope);
      outcomes.push(envelope);
      this.commands.push({ step, envelope, payload });
    }
    this.results.set(step.id, outcomes.at(-1));
    this.state.label(!!step.repeat);
    if (step.repeat) {
      const keys = outcomes.map(countKey);
      const counts = Object.fromEntries([...new Set(keys)].sort().map((k) => [k, keys.filter((x) => x === k).length]));
      return { id: step.id, counts };
    }
    const [r] = outcomes;
    return {
      id: step.id, status: r.status, error: r.error?.symbol ?? null, field: r.error?.field ?? null, replayed: r.replayed, businessDate: r.businessDate,
      auditDate: this.state.lastAuditDate(), journal: this.state.labels.get(r.reference) ?? null, result: r.result && Object.keys(r.result).sort(),
    };
  }

  /** Steps so far that ended in another way than the scenario says. */
  wrongSteps() {
    return this.scenario.steps.flatMap((s) => {
      const r = this.results.get(s.id);
      if (!r || s.repeat || (r.status === s.expect.status && (r.error?.symbol ?? null) === (s.expect.error ?? null))) return [];
      return [`${s.id}: expected ${s.expect.error ?? s.expect.status}, got ${countKey(r)}${r.error?.field ? ` in ${r.error.field}` : ''}${r.error?.detail ? ` (${r.error.detail})` : ''}`];
    });
  }

  /** What the scenario documents leave out: the members of the envelope, the HTTP status and the message text. */
  checkEnvelope(step, httpStatus, e) {
    const bad = (m) => this.problems.push(`${step.id}: ${m}`);
    const { all, required } = this.contracts.members;
    for (const k of required) if (!(k in e)) bad(`the envelope has no ${k}`);
    for (const k of Object.keys(e)) if (!all.includes(k)) bad(`the envelope has an unknown member ${k}`);
    const entry = e.error ? this.contracts.http.get(e.error.symbol) : null;
    if (e.error && !entry) bad(`error ${e.error.symbol} is not in the catalogue`);
    else if (entry && (entry.code !== e.error.code || entry.en !== e.error.message)) bad(`error ${e.error.symbol} has code ${e.error.code} and text "${e.error.message}"`);
    const wanted = entry ? entry.http : e.status === 'PENDING_APPROVAL' ? 202 : 200;
    if (httpStatus !== wanted) bad(`HTTP status ${httpStatus} for ${countKey(e)}, expected ${wanted}`);
  }

  /** SPEC section 4: every command outcome adds one audit record. */
  checkAudit() {
    const records = this.session.query('select user_id, channel, operation, request_key, outcome, replayed, error_code, reference, approval_id, correlation_id, payload_digest from v_audit order by audit_no');
    if (records.length !== this.commands.length) this.problems.push(`${records.length} audit records for ${this.commands.length} commands`);
    this.commands.slice(0, records.length).forEach(({ step, envelope: e, payload }, i) => {
      const expected = {
        user_id: step.actor, channel: step.channel, operation: step.operation, request_key: e.requestKey, outcome: e.status, replayed: e.replayed ? 'Y' : 'N',
        error_code: e.error?.code ?? null, reference: e.reference, approval_id: e.approvalId, payload_digest: hasUtf8Form(payload) ? sha256(compactJson(payload)) : null,
        // A replay answers with the stored identifier and is recorded under its own.
        correlation_id: e.replayed ? records[i].correlation_id : e.correlationId,
      };
      this.problems.push(...differences(expected, records[i], `audit record ${i + 1} of ${step.id}`));
    });
    if (new Set(records.map((r) => r.correlation_id)).size !== records.length) this.problems.push('two audit records have the same correlation identifier');
  }

  /** SPEC section 8, AUDIT_SEAL: the chain over the records in ascending order. */
  checkSeals() {
    const records = this.session.query('select to_jsonb(a)::text as text from v_audit a order by audit_no').map((r) => {
      const record = JSON.parse(r.text);
      // The wire form of a timestamp always has six decimals.
      return { ...record, occurred_at: `${record.occurred_at}${record.occurred_at.includes('.') ? '' : '.'}`.replace(/\.(\d*)$/, (_, d) => `.${d.padEnd(6, '0')}`) };
    });
    let previous = null;
    let sealed = 0;
    for (const s of this.session.query('select business_date::text as day, record_count as records, first_audit_no as first, last_audit_no as last, digest, previous_digest from v_audit_seal order by business_date').map((r) => ({ ...r, ...whole(r, 'records', 'first', 'last') }))) {
      const covered = records.filter((r) => r.audit_no > sealed && r.audit_no <= (s.last ?? sealed));
      const expected = { records: covered.length, first: covered[0]?.audit_no ?? null, last: covered.at(-1)?.audit_no ?? null, digest: sha256(`${previous ?? ''}\n${covered.map(compactJson).join('\n')}`), previous_digest: previous };
      const { day, ...found } = s;
      this.problems.push(...differences(expected, found, `audit seal of ${day}`));
      previous = s.digest;
      sealed = s.last ?? sealed;
    }
  }

  resolve(v) {
    if (Array.isArray(v)) return v.map((x) => this.resolve(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.resolve(x)]));
    if (typeof v !== 'string') return v;
    return v.replace(PLACEHOLDER, (text, step, where) => {
      const found = where.split('.').reduce((o, part) => o?.[part], this.results.get(step));
      if (found === undefined || found === null) throw new MissingValue(`${text} has no value`);
      return String(found);
    });
  }
}

/**
 * Runs one scenario and compares it with the expected document.
 * @returns {{id: string, outcome: 'match'|'differs'|'not implemented'|'stopped', detail: string[], steps: number, statements: number, milliseconds: number, document?: any, log?: any[]}}
 */
export function runScenario(engine, contracts, id) {
  const started = performance.now();
  const session = engine.session();
  const scenario = contracts.scenario(id);
  const run = new Run(contracts, session, scenario);
  const done = (outcome, detail, more = {}) => ({ id, outcome, detail, commands: scenario.steps.reduce((n, s) => n + (s.repeat ?? 1), 0), statements: session.machine.steps, milliseconds: Math.round(performance.now() - started), ...more });
  try {
    const document = run.document();
    const { engine: _, ...expected } = contracts.expected(id);
    const found = [...differences(expected, document), ...run.problems];
    const detail = found.length > MAX_DIFFERENCES ? [...found.slice(0, MAX_DIFFERENCES), `and ${found.length - MAX_DIFFERENCES} more`] : found;
    return done(found.length ? 'differs' : 'match', detail, { document, log: session.system.log });
  } catch (e) {
    if (e instanceof NotImplemented) {
      // The steps before the stub are complete, so a wrong one is a finding.
      const wrong = [...run.wrongSteps(), ...run.problems];
      return done(wrong.length ? 'differs' : 'not implemented', [...wrong, `${e.message} is not implemented, ${run.results.size} of ${scenario.steps.length} steps ran`]);
    }
    if (e instanceof NotInterpreted) return done('stopped', [e.message], { log: session.system.log });
    if (e instanceof MissingValue) return done('differs', [...run.wrongSteps(), e.message, ...run.problems], { log: session.system.log });
    throw e;
  } finally {
    session.close();
  }
}
