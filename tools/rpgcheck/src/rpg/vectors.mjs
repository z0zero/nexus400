import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Project, loadConfig } from '../project.mjs';
import { Diagnostics } from '../diag.mjs';
import { Machine, NotInterpreted } from './interp.mjs';
import { isoText, literal, parseIso, RpgError, text } from './decimal.mjs';

export const NOTICE = 'Interpreted by the project subset interpreter. Not an IBM compiler result.';

const date = (t) => ({ k: 'd', v: parseIso(t) });
const n = (x) => literal(String(x));

/** Result of a call in the notation of the vector file: money and rates as text, counts as numbers. */
function plain(v) {
  if (v?.k === 'n') return v.int ? Number(v.v) : text(v);
  if (v?.k === 'd') return isoText(v.v);
  return v;
}

/** The procedure behind every rule of the vector file. */
export const RULES = {
  postingScale: (r, i) => ({ scale: r('nxPostingScale', i.currency) }),
  round: (r, i) => ({ rounded: r('nxRound', n(i.amount), n(i.scale)) }),
  roundRefused: (r, i) => refused(() => r('nxRound', n(i.amount), n(i.scale))),
  round6: (r, i) => ({ rounded: r('nxRound6', n(i.amount)) }),
  round12: (r, i) => ({ rounded: r('nxRound12', n(i.amount)) }),
  isAtScale: (r, i) => ({ atScale: r('nxIsAtScale', n(i.amount), n(i.scale)) }),
  tierRate: (r, i, cx) => ({ rate: r('nxSelectRate', n(i.balance), cx.tiers, n(cx.tierCount)) }),
  simpleInterest: (r, i) => ({ interest: r('nxSimpleInterest', n(i.balance), n(i.annualRate), n(i.days)) }),
  postedDelta: (r, i) => ({ delta: r('nxPostedDelta', n(i.accrued), n(i.accruedPosted), n(i.scale)) }),
  termAccrual: (r, i) => ({ accrued: r('nxTermAccrual', n(i.principal), n(i.annualRate), date(i.startDate), date(i.maturityDate), date(i.nextBusinessDate)) }),
  interestTax: (r, i) => ({ tax: r('nxInterestTax', n(i.gross), n(i.ratePercent), i.currency, n(i.taxableBase), n(i.exemptUpTo)) }),
  periodicRate: (r, i) => ({ periodicRate: r('nxPeriodicRate', n(i.annualRate)) }),
  annuityPayment: (r, i) => ({ payment: r('nxAnnuityPayment', n(i.principal), n(i.annualRate), n(i.termMonths), n(i.scale)) }),
  schedule: (r, i, cx) => {
    const { count, payment, rows } = schedule(r, i, cx);
    const cents = (k) => rows.reduce((t, x) => t + BigInt(x[k].replace('.', '')), 0n);
    const money = (v) => text({ v, s: 2 });
    const last = rows[rows.length - 1] ?? {};
    return { count, payment, totalPrincipal: money(cents('principal')), totalInterest: money(cents('interest')), lastPrincipal: last.principal, lastDueDate: last.dueDate };
  },
  scheduleRefused: (r, i, cx) => { const { count, payment } = schedule(r, i, cx); return { refused: count === 0 && payment === '0.00' }; },
  instalment: (r, i, cx) => { const { rows } = schedule(r, i, cx); const x = rows[i.number - 1] ?? {}; return { dueDate: x.dueDate, principal: x.principal, interest: x.interest }; },
  penalty: (r, i) => ({ penalty: r('nxPenalty', n(i.principalDue), n(i.interestDue), n(i.penaltyRate), n(i.days), n(i.scale)) }),
  payoffAccrual: (r, i) => ({ accrued: r('nxPayoffAccrual', n(i.scheduledPrincipal), n(i.annualRate), date(i.accrualStart), date(i.businessDate), n(i.scale)) }),
  provisionFee: (r, i) => ({ fee: r('nxProvisionFee', n(i.principal), n(i.feeRate), n(i.scale)) }),
  fxConvert: (r, i) => ({ converted: r('nxFxConvert', n(i.amount), n(i.fxRate), n(i.scale)) }),
  fxDealRate: (r, i) => ({ fxRate: r('nxFxDealRate', i.customerSellsForeign, n(i.buyRate), n(i.sellRate)) }),
  fxRateUsable: (r, i) => ({ usable: r('nxFxRateUsable', date(i.rateDate), date(i.businessDate), n(i.maxAgeDays)) }),
  daysBetween: (r, i) => ({ days: r('nxDaysBetween', date(i.fromDate), date(i.toDate)) }),
  addMonths: (r, i) => ({ date: r('nxAddMonths', date(i.baseDate), n(i.months)) }),
  isBusinessDay: (r, i, cx) => ({ businessDay: r('nxIsBusinessDay', date(i.date), cx.holidays, n(i.holidayCount)) }),
  nextBusinessDay: (r, i, cx) => ({ nextDate: r('nxNextBusinessDay', date(i.date), cx.holidays, n(cx.holidayCount)) }),
  isMonthEnd: (r, i, cx) => ({ monthEnd: r('nxIsMonthEnd', date(i.date), cx.holidays, n(cx.holidayCount)) }),
  isYearEnd: (r, i, cx) => ({ yearEnd: r('nxIsYearEnd', date(i.date), cx.holidays, n(cx.holidayCount)) }),
};

/** A refusal must be the escape message of the module, not some other program exception. */
function refused(f) {
  try { f(); return { refused: false }; } catch (x) { if (!(x instanceof RpgError)) throw x; return x.escape ? { refused: true } : { refused: `status ${x.status}: ${x.message}` }; }
}

function schedule(r, i, cx) {
  const rows = cx.cell('nxBuildSchedule', 5);
  const payment = cx.cell('nxBuildSchedule', 6);
  const count = r('nxBuildSchedule', n(i.principal), n(i.annualRate), n(i.termMonths), date(i.startDate), n(i.scale), rows, payment);
  return { count, payment: plain(payment.v), rows: rows.items.slice(0, count).map((x) => Object.fromEntries([['number', 'NUMBER'], ['dueDate', 'DUEDATE'], ['principal', 'PRINCIPAL'], ['interest', 'INTEREST']].map(([k, u]) => [k, plain(x.subs.get(u).v)]))) };
}

/** Message API of the rule modules: *ESCAPE ends the call stack down to the entry it is sent to. */
export function sendProgramMessage(args, machine, frame) {
  const s = (i) => String(args[i].v).trimEnd();
  if (s(4) !== '*ESCAPE') return;
  const back = Number(args[6].v.v);
  const base = s(5) === '*' ? frame.depth : s(5) === '*PGMBDY' ? 1 : null;
  if (base === null) throw new NotInterpreted(`Call stack entry ${s(5)} is outside the interpreted subset`);
  throw Object.assign(new RpgError(9999, `${s(0)} ${s(2)}`), { target: base - back, escape: s(0) });
}

/** Loads modules with their static analysis; a module with errors is not interpreted. */
export function loadModules(root, files, diags, config = {}) {
  const project = new Project({ root, diags, config, files, contracts: null });
  project.loadSql();
  project.loadDisplayFiles();
  project.loadRpg();
  return project.modules;
}

/** Runs a test program that writes TAP to QSYSPRT and ends with an escape message when a check fails. */
export function runTestProgram({ root, file, diags = new Diagnostics() }) {
  const files = [...readdirSync(path.join(root, 'qrpglesrc/rules')).filter((f) => f.endsWith('.rpgle')).map((f) => path.join(root, 'qrpglesrc/rules', f)), path.resolve(root, file)];
  const modules = loadModules(root, files, diags, loadConfig(root).config);
  const errors = diags.items.filter((d) => d.severity === 'error');
  if (errors.length) throw new Error(`Static errors:\n${errors.map((d) => `${d.file}:${d.line}:${d.col} ${d.rule} ${d.message}`).join('\n')}`);
  const lines = [];
  const machine = new Machine(modules, { programs: { QMHSNDPM: sendProgramMessage }, print: (_, t) => lines.push(t.trimEnd()) });
  let escape = null;
  try { machine.runProgram(modules[modules.length - 1]); } catch (x) { if (!(x instanceof RpgError)) throw x; escape = x.message; }
  return { notice: NOTICE, lines, escape, steps: machine.steps };
}

export function runVectorFile({ root, vectors, select = [], diags = new Diagnostics() }) {
  const doc = JSON.parse(readFileSync(vectors, 'utf8'));
  const dir = path.join(root, 'qrpglesrc/rules');
  if (!existsSync(dir)) throw new Error(`Rule modules ${dir} do not exist`);
  const files = ['nxmoney', 'nxintr', 'nxloanr', 'nxfxr', 'nxcalr'].map((m) => path.join(dir, `${m}.rpgle`));
  const modules = loadModules(root, files, diags, loadConfig(root).config);
  const errors = diags.items.filter((d) => d.severity === 'error');
  if (errors.length) throw new Error(`The rule modules have static errors, so they are not interpreted:\n${errors.map((d) => `${d.file}:${d.line}:${d.col} ${d.rule} ${d.message}`).join('\n')}`);

  const fresh = () => {
    const machine = new Machine(modules, { programs: { QMHSNDPM: sendProgramMessage } });
    const parm = (name, i) => machine.exports.get(name.toUpperCase()).proc.sig.parms[i].type;
    const cell = (name, i) => machine.cell(parm(name, i), { inz: false });
    const tiers = cell('nxSelectRate', 1);
    doc.rateTiers.forEach((t, i) => { const x = tiers.items[i].subs; x.get('MINBALANCE').v = machine.convert(n(t.minBalance), x.get('MINBALANCE').type); x.get('RATE').v = machine.convert(n(t.rate), x.get('RATE').type); });
    const holidays = cell('nxIsBusinessDay', 1);
    doc.holidays.forEach((h, i) => { holidays.items[i].v = date(h); });
    return { machine, cell, tiers, tierCount: doc.rateTiers.length, holidays, holidayCount: doc.holidays.length };
  };

  const results = [];
  const rules = {};
  for (const v of doc.vectors) {
    if (select.length && !select.some((s) => v.id.startsWith(s))) continue;
    const c = (rules[v.rule] ??= { pass: 0, fail: 0, skip: 0 });
    const out = { id: v.id, rule: v.rule, status: 'pass', detail: '' };
    results.push(out);
    if (!RULES[v.rule]) { out.status = 'skip'; out.detail = `Rule ${v.rule} has no mapping`; c.skip++; continue; }
    const cx = fresh();
    try {
      const got = RULES[v.rule]((name, ...args) => plain(cx.machine.callExport(name, args)), v.input, cx);
      const wrong = Object.entries(v.expected).filter(([k, x]) => got[k] !== x);
      if (wrong.length) { out.status = 'fail'; out.detail = wrong.map(([k, x]) => `${k} expected ${x}, got ${got[k]}`).join('; '); }
    } catch (x) {
      if (x instanceof NotInterpreted) { out.status = 'skip'; out.detail = x.message; } else if (x instanceof RpgError) { out.status = 'fail'; out.detail = `program status ${x.percolated ?? x.status}: ${x.message}`; } else throw x;
    }
    c[{ pass: 'pass', fail: 'fail', skip: 'skip' }[out.status]]++;
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  return { notice: NOTICE, vectors: path.basename(vectors), total: results.length, passed: count('pass'), failed: count('fail'), skipped: count('skip'), rules, results };
}
