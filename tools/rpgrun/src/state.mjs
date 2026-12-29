/**
 * The normalised state document of contracts/schema/normalised-state.schema.json, read from the read views only.
 * tools/oracle/nxoracle/scenario.py writes the same document from the independent model.
 */

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const accrual = (v) => { const [whole, part = ''] = v.split('.'); return `${whole}.${part.padEnd(6, '0')}`; };

/** JSON with sorted keys and the separators that Python writes by default. */
export function sortedJson(v, comma = ', ', colon = ': ') {
  const write = (x) => {
    if (Array.isArray(x)) return `[${x.map(write).join(comma)}]`;
    if (x && typeof x === 'object') return `{${Object.keys(x).sort(byText).map((k) => `${JSON.stringify(k)}${colon}${write(x[k])}`).join(comma)}}`;
    return JSON.stringify(x);
  };
  return write(v);
}

export class State {
  /** @param {import('./engine.mjs').Session} session before the first command */
  constructor(session) {
    this.session = session;
    this.labels = new Map();
    this.last = Number(this.rows('select coalesce(max(journal_no), 0)::text as n from v_journal')[0].n);
    this.seed = { deposits: this.deposits(), loans: this.loans() };
  }

  rows(sql) { return this.session.query(sql); }

  /** Journals after a journal number in creation order. */
  journals(after) {
    const heads = this.rows(`select journal_no::text as no, reference, txn_code, business_date::text as business_date, origin_branch, narrative, reversal_of from v_journal where journal_no > ${after} order by journal_no`);
    const lines = Map.groupBy(this.rows(`select journal_no::text as no, branch_code, gl_code, account_no, currency, dr_cr, amount::text as amount from v_journal_line where journal_no > ${after}`), (l) => l.no);
    return heads.map((h) => ({ no: Number(h.no), reference: h.reference, reversalOf: h.reversal_of, head: h, lines: (lines.get(h.no) ?? []) }));
  }

  journal(j, label) {
    const key = (l) => [l.branch_code, l.gl_code, l.account_no ?? '', l.currency, l.dr_cr];
    const order = (a, b) => { const [x, y] = [key(a), key(b)]; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return byText(x[i], y[i]); return Number(a.amount) - Number(b.amount); };
    return {
      label, txnCode: j.head.txn_code, businessDate: j.head.business_date, originBranch: j.head.origin_branch, narrative: j.head.narrative, reversalOf: this.labels.get(j.reversalOf) ?? j.reversalOf,
      lines: [...j.lines].sort(order).map((l) => ({ branch: l.branch_code, gl: l.gl_code, accountNo: l.account_no, currency: l.currency, drCr: l.dr_cr, amount: l.amount })),
    };
  }

  /** Labels the journals of one step. A repeated step may post in any order, so its labels follow the content. */
  label(byContent) {
    let created = this.journals(this.last);
    if (!created.length) return;
    this.last = created.at(-1).no;
    if (byContent) created = created.map((j) => [sortedJson(this.journal(j, null)), j]).sort((a, b) => byText(a[0], b[0])).map(([, j]) => j);
    this.first ??= Math.min(...created.map((j) => j.no)) - 1;
    for (const j of created) this.labels.set(j.reference, `J${this.labels.size + 1}`);
  }

  deposits() {
    return this.rows('select account_no, td_status, principal::text as principal, rate::text as rate, start_date::text as start_date, maturity_date::text as maturity_date, instruction from v_term_deposit order by account_no')
      .map((t) => ({ accountNo: t.account_no, status: t.td_status, principal: t.principal, rate: accrual(t.rate), startDate: t.start_date, maturityDate: t.maturity_date, instruction: t.instruction }));
  }

  loans() {
    const parts = Map.groupBy(this.rows('select account_no, instalment_no::text as no, instalment_status, due_date::text as due_date, principal::text as principal, interest::text as interest from v_loan_instalment order by account_no, instalment_no'), (i) => i.account_no);
    return this.rows('select account_no, loan_status, payment::text as payment from v_loan order by account_no')
      .map((l) => ({ accountNo: l.account_no, status: l.loan_status, payment: l.payment, instalments: (parts.get(l.account_no) ?? []).map((i) => [i.no, i.instalment_status, i.due_date, i.principal, i.interest].join(':')) }));
  }

  /** Business date of the newest audit record. */
  lastAuditDate() { return this.rows('select business_date::text as day from v_audit order by audit_no desc limit 1')[0]?.day ?? null; }

  /** Batch runs in the order in which they first started. */
  batches() {
    const steps = Map.groupBy(this.rows('select run_id, step_name, step_status, item_count::text as items, journal_count::text as journals from v_batch_step order by run_id, step_no'), (s) => s.run_id);
    return this.rows('select run_id, batch_kind, business_date::text as business_date, run_status, attempt_count::text as attempts from v_batch_run order by started_at, length(run_id), run_id')
      .map((r) => ({ kind: r.batch_kind, businessDate: r.business_date, status: r.run_status, attempts: Number(r.attempts), steps: (steps.get(r.run_id) ?? []).map((s) => [s.step_name, s.step_status, s.items, s.journals].join(':')) }));
  }

  /** Items that are new or differ from the seed. */
  changed(now, seed) {
    const before = new Map(seed.map((x) => [x.accountNo, JSON.stringify(x)]));
    return now.filter((x) => before.get(x.accountNo) !== JSON.stringify(x));
  }

  list(sql) { return this.rows(sql).map((r) => r.item).sort(byText); }

  document() {
    const number = (label) => Number(label.slice(1));
    const journals = this.first === undefined ? [] : this.journals(this.first).map((j) => this.journal(j, this.labels.get(j.reference))).sort((a, b) => number(a.label) - number(b.label));
    const [day] = this.rows('select business_date::text as business_date, day_state from v_business_day');
    return {
      journals,
      accounts: this.rows('select account_no, currency, ledger_balance::text as ledger, available_balance::text as available, account_status, restriction, accrued_interest::text as accrued, accrued_posted::text as posted from v_account order by account_no')
        .map((a) => ({ accountNo: a.account_no, currency: a.currency, ledger: a.ledger, available: a.available, status: a.account_status, restriction: a.restriction, accruedInterest: accrual(a.accrued), accruedPosted: a.posted })),
      gl: Object.fromEntries(this.rows(`select branch_code || '/' || gl_code || '/' || currency as key, (sum(debit_total) - sum(credit_total))::text as value
        from v_gl_movement group by branch_code, gl_code, currency having sum(debit_total) <> sum(credit_total)`).map((g) => [g.key, g.value]).sort((a, b) => byText(a[0], b[0]))),
      termDeposits: this.changed(this.deposits(), this.seed.deposits),
      loans: this.changed(this.loans(), this.seed.loans),
      batches: this.batches(),
      openItems: {
        approvals: this.list("select operation as item from v_approval where approval_status = 'PENDING'"),
        exceptions: this.list("select exception_type as item from v_exception where exception_status = 'OPEN'"),
        suspense: this.list("select amount::text || ':' || reason as item from v_suspense where suspense_status = 'OPEN'"),
        orders: this.list("select rail || ':' || amount::text || ':' || order_status as item from v_payment_order"),
        riskFlags: this.list("select rule_code || ':' || amount::text as item from v_risk_flag where flag_status = 'OPEN'"),
        holds: this.list("select account_no || ':' || amount::text as item from v_hold where hold_status = 'ACTIVE'"),
        tills: this.list("select user_id || ':' || expected_amount::text as item from v_till where till_status = 'OPEN'"),
      },
      day: { businessDate: day.business_date, state: day.day_state },
    };
  }
}
