// @vitest-environment node
import contract from '@contracts/read-views.json'
import { describe, expect, it } from 'vitest'
import * as q from '@/engine/queries'
import { journalLineRow } from '@/engine/queries/rows'
import { approve, batch, createEngine, run } from './helpers'

const DINA = '001400000001'

/** One day with activity in every table, then the month end and the next start of day. */
function busyEngine() {
  const engine = createEngine()
  run(engine, 'CSR01', 'HOLD_PLACE', { accountNo: DINA, amount: '100000', reason: 'card dispute' })
  run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '002400000001', amount: '250000' }, { key: 'busy-transfer' })
  const reversal = run(engine, 'TELLER01', 'REVERSAL', { reference: 'NX40019', reason: 'wrong branch' })
  approve(engine, 'HEADTLR01', reversal)
  run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '7700888', beneficiaryName: 'Synthetic Person', amount: '100000' })
  run(engine, 'SVCCHNL', 'INCOMING_CREDIT', { rail: 'BIFAST', toAccountNo: '999999999999', amount: '50000', senderBank: 'BANK-C', senderName: 'Synthetic Sender' }, { channel: 'RAIL' })
  run(engine, 'TELLER31', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '150000000' })
  run(engine, 'HEADTLR31', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '150000000' })
  run(engine, 'OPER01', 'RECONCILE', {})
  run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '99990000' })
  batch(engine, 'EOD', '2026-01-30')
  batch(engine, 'EOM', '2026-01-30')
  batch(engine, 'SOD', '2026-02-02')
  return engine
}

const { state } = busyEngine()
const { views } = contract as unknown as { views: Record<string, { name: string; type: string; nullable: boolean; values?: string[] }[]> }
const patterns: Record<string, RegExp> = {
  money: /^-?\d+\.\d{2}$/, accrual: /^-?\d+\.\d{6}$/, rate: /^\d+\.\d{6}$/, date: /^\d{4}-\d{2}-\d{2}$/, timestamp: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/,
}

function columnProblem(value: unknown, { type, nullable, values }: { type: string; nullable: boolean; values?: string[] }): string | null {
  if (value === null) return nullable ? null : 'must not be null'
  if (type === 'int' || type === 'bigint') return Number.isSafeInteger(value) ? null : `is not a whole number: ${String(value)}`
  if (typeof value !== 'string') return `is not text: ${String(value)}`
  if (values && !values.includes(value)) return `is not one of ${values.join()}: ${value}`
  return patterns[type]?.test(value) === false ? `is not a ${type}: ${value}` : null
}

const rowsByView: Record<string, readonly object[]> = {
  V_USER: q.users(state), V_BUSINESS_DAY: [q.businessDay(state)], V_CUSTOMER: q.customers(state), V_ACCOUNT: q.accounts(state), V_HOLD: q.holds(state), V_JOURNAL: q.journals(state),
  V_JOURNAL_LINE: state.journals.flatMap((journal) => journal.lines.map((line, position) => journalLineRow(journal, line, position))),
  V_GL_MOVEMENT: q.glMovements(state), V_GL_SNAPSHOT: q.glSnapshots(state), V_APPROVAL: q.approvals(state), V_REQUEST: q.requests(state), V_TILL: q.tills(state), V_TERM_DEPOSIT: q.termDeposits(state), V_LOAN: q.loans(state),
  V_LOAN_INSTALMENT: q.loan(state, '001700000001')?.instalments ?? [], V_PAYMENT_ORDER: q.paymentOrders(state), V_VIRTUAL_ACCOUNT: q.virtualAccounts(state), V_BILLER: q.billers(state),
  V_MERCHANT: q.merchants(state), V_SUSPENSE: q.suspenseItems(state), V_FX_RATE: q.fxRates(state), V_BATCH_RUN: q.batchRuns(state), V_BATCH_STEP: q.batchRun(state, 'BR1')?.steps ?? [],
  V_RECON_RUN: q.reconRuns(state).map((item) => item.run), V_RECON_CHECK: q.reconRuns(state).flatMap((item) => item.checks), V_EXCEPTION: q.exceptions(state), V_RISK_FLAG: q.riskFlags(state),
  V_AUDIT: q.auditRecords(state), V_AUDIT_SEAL: q.auditSeals(state), V_PARAMETER: q.parameters(state),
}

describe('read views', () => {
  it('covers every view of the contract', () => expect(Object.keys(rowsByView).sort()).toEqual(Object.keys(views).sort()))

  it.each(Object.entries(views))('%s has the contract columns and types', (view, columns) => {
    const rows = rowsByView[view] ?? []
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(columns.map((column) => column.name).sort())
      const values = row as Record<string, unknown>
      expect(columns.map((column) => [column.name, columnProblem(values[column.name], column)]).filter(([, problem]) => problem !== null)).toEqual([])
    }
  })
})

describe('accounts and journals', () => {
  it('finds customers and accounts by number and name', () => {
    expect(q.customers(state, { query: 'dina' }).map((row) => row.cif_no)).toEqual(['0010000001'])
    expect(q.customers(state, { branch: '003', risk: 'HIGH' }).map((row) => row.customer_name)).toEqual(['Bahari Logistik'])
    expect(q.customer(state, '0010000001')?.account_count).toBe(3)
    expect(q.accounts(state, { query: '001-400-000001' }).map((row) => row.account_no)).toEqual([DINA])
    expect(q.accounts(state, { query: '-' })).toEqual([])
    expect(q.accounts(state, { kind: 'LOAN' }).map((row) => row.account_no)).toEqual(['001700000001'])
    expect(q.account(state, 'missing')).toBeNull()
  })

  it('computes the available balance from ledger and holds', () => {
    const engine = createEngine()
    run(engine, 'CSR01', 'HOLD_PLACE', { accountNo: DINA, amount: '100000', reason: 'card dispute' })
    expect(q.account(engine.state, DINA)).toMatchObject({ ledger_balance: '12500000.00', hold_balance: '100000.00', available_balance: '12400000.00' })
  })

  it('gives a statement whose running balance ends at the ledger balance', () => {
    const february = q.statement(state, DINA)
    const january = q.statement(state, DINA, { from: '2026-01-30', to: '2026-01-31' })
    expect(january?.lines.at(-1)?.balance_after).toBe(january?.closing)
    expect(february?.opening).toBe(january?.closing)
    expect(february?.closing).toBe(q.account(state, DINA)?.ledger_balance)
    expect(q.statement(state, 'missing')).toBeNull()
  })

  it('tells the story of a reversed journal in order', () => {
    const detail = q.journalDetail(state, 'NX40019')
    expect(detail).toMatchObject({ reversible: false, orderId: null, journal: { journal_status: 'REVERSED', reversed_by: 'NX40020', amount: '250000.00', currency: 'IDR', line_count: 4 } })
    expect(detail?.events.map((event) => event.type)).toEqual(['POSTED', 'REVERSED'])
    expect(q.journalDetail(state, 'NX40020')?.events.map((event) => event.type)).toEqual(['REQUESTED', 'APPROVED', 'POSTED'])
    expect(q.journalDetail(state, 'NX40021')?.events.map((event) => event.type)).toEqual(['POSTED', 'ORDER_SENT', 'ORDER_IN_DOUBT'])
    expect(q.journals(state, { status: 'REVERSED' }).map((row) => row.reference)).toEqual(['NX40019'])
    expect(q.journals(state, { accountNo: DINA, txnCode: 'TRF' }).every((row) => row.txn_code === 'TRF')).toBe(true)
    expect(q.journalDetail(state, 'NX1')).toBeNull()
  })

  it('projects a term deposit and quotes a loan payoff', () => {
    const seeded = createEngine().state
    // 10000000 * 3.25 * 31 / 36500 = 27602.74, tax 20% = 5520.60
    expect(q.termDeposit(seeded, '001500000001')?.projection).toEqual({ grossInterest: '27603.00', tax: '5521.00', netInterest: '22082.00' })
    // 12000000 * 12 * 28 / 36500 = 110465.75
    expect(q.loan(seeded, '001700000001')?.payoffQuote).toEqual({ businessDate: '2026-01-30', principal: '12000000.00', interestDue: '0.00', accruedInterest: '110466.00', penalty: '0.00', total: '12110466.00' })
  })
})

describe('ledger reports', () => {
  it.each([undefined, '000', '001', '002', '003'])('balances for branch %s', (branch) => {
    const trial = q.trialBalance(state, { branch })
    expect(trial.balanced).toBe(true)
    for (const total of trial.totals) expect(total.debitTotal).toBe(total.creditTotal)
    for (const section of q.balanceSheet(state, { branch }).sections) expect(section.difference).toBe('0.00')
  })

  it('starts every list with one entry per currency with rupiah', () => {
    const inOrder = ['IDR', 'EUR', 'SGD', 'USD']
    expect(q.trialBalance(state).totals.map(({ currency }) => currency)).toEqual(inOrder)
    expect(q.balanceSheet(state).sections.map(({ currency }) => currency)).toEqual(inOrder)
    expect(q.branchCash(state).totals.map(({ currency }) => currency)).toEqual(inOrder)
  })

  it('agrees between the trial balance, the GL ledger and the balance sheet', () => {
    const ledger = q.glLedger(state, '2010', { from: '2026-01-30' })
    const row = q.trialBalance(state).rows.find((item) => item.gl === '2010' && item.currency === 'IDR')
    expect(ledger?.closing).toBe(`-${row?.closingCredit}`)
    expect(ledger?.items.at(-1)?.balance).toBe(ledger?.closing)
    const sheet = q.balanceSheet(state).sections[0]
    expect(sheet?.currency).toBe('IDR')
    expect(sheet?.liabilities.find((item) => item.gl === '2010')?.amount).toBe(row?.closingCredit)
    expect(q.incomeStatement(state).sections[0]?.netResult).toBe(sheet?.currentResult)
    expect(q.glLedger(state, '9999')).toBeNull()
  })

  it('keeps the yearly result in the income statement after the closing journal', () => {
    const engine = createEngine({ businessDate: '2026-12-31' })
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000' })
    for (const kind of ['EOD', 'EOM', 'EOY'] as const) expect(batch(engine, kind, '2026-12-31').status).toBe('COMPLETED')
    expect(q.incomeStatement(engine.state).sections[0]?.expense.length).toBeGreaterThan(0)
    expect(q.balanceSheet(engine.state).sections[0]?.currentResult).toBe('0.00')
  })
})

describe('operational reports', () => {
  it('derives every overview figure from the ledger', () => {
    const engine = createEngine()
    const before = q.overview(engine.state)
    run(engine, 'TELLER01', 'CASH_DEPOSIT', { accountNo: DINA, amount: '750000' })
    const after = q.overview(engine.state)
    const idr = (view: typeof after) => view.depositsByCurrency.find((item) => item.currency === 'IDR')
    const units = (text: string | undefined) => BigInt((text ?? '0.00').replace('.', ''))
    expect(units(idr(after)?.creditTotal) - units(idr(before)?.creditTotal)).toBe(75000000n)
    expect(after.today.journalCount).toBe(before.today.journalCount + 1)
    expect(after.lastJournals).toHaveLength(5)
    expect(after.loansOutstandingIdr).toBe('12000000.00')
    for (const item of [...after.depositsByCurrency, ...q.overview(state, { branch: '001' }).depositsByCurrency]) {
      expect(units(item.opening) + units(item.creditTotal) - units(item.debitTotal)).toBe(units(item.ledgerBalance))
    }
    expect(after.depositsByCurrency.map((item) => item.currency)).toEqual(['IDR', 'EUR', 'SGD', 'USD'])
  })

  it('sorts deposits and loans into buckets', () => {
    const seeded = createEngine().state
    expect(q.depositMaturity(seeded)).toMatchObject({ totalCount: 1, totalPrincipal: '10000000.00', buckets: [{ bucket: 'UP_TO_7', count: 1, accruedPosted: '24932.00' }, {}, {}, {}, {}] })
    expect(q.depositMaturity(seeded, { branch: '002' }).totalCount).toBe(0)
    expect(q.loanPortfolio(state)).toMatchObject({ totalCount: 1, totalOutstanding: '12000000.00', buckets: [{ bucket: 'CURRENT', count: 1, dueAmount: '1066185.00' }, {}, {}, {}, {}] })
  })

  it('shows vault and teller cash and the next batch', () => {
    const seeded = createEngine().state
    const cash = q.branchCash(seeded, { branch: '001' }).rows.find((row) => row.currency === 'IDR')
    expect(cash).toMatchObject({ tellers: '100000000.00', openTills: 1 })
    expect(q.businessDayOutlook(seeded)).toMatchObject({ nextBusinessDate: '2026-02-02', isMonthEnd: true, isYearEnd: false, requiredBatch: { kind: 'EOD', businessDate: '2026-01-30' } })
    expect(q.auditRecords(state, { user: 'TELLER01', outcome: 'PENDING_APPROVAL' }).map((row) => row.operation)).toEqual(['REVERSAL'])
  })

  it('filters tills by owner and virtual accounts by status', () => {
    const engine = createEngine()
    run(engine, 'TELLER02', 'TILL_OPEN', { amount: '1000000' })
    run(engine, 'CSR01', 'VA_CLOSE', { vaNo: '88001000000001' })
    expect(q.tills(engine.state).map((row) => row.user_id)).toEqual(['TELLER01', 'TELLER02'])
    expect(q.tills(engine.state, { userId: 'TELLER02' }).map((row) => row.user_id)).toEqual(['TELLER02'])
    expect(q.tills(engine.state, { userId: 'TELLER31' })).toEqual([])
    const numbers = (status?: string) => q.virtualAccounts(engine.state, { status }).map((row) => row.va_no)
    expect([numbers(), numbers('ACTIVE'), numbers('CLOSED')]).toEqual([['88001000000001', '88003000000001'], ['88003000000001'], ['88001000000001']])
  })

  it('names the maker of an order and the range of a parameter', () => {
    expect(q.paymentOrders(state)).toMatchObject([{ order_id: 'PO1', maker: 'TELLER01' }])
    expect(q.parameters(state).find((row) => row.parameter_key === 'fx.rate.maxAgeDays')).toMatchObject({ min_value: 0, max_value: 30 })
    expect(q.parameters(state).find((row) => row.parameter_key === 'tax.interest.ratePercent')).toMatchObject({ min_value: null, max_value: null })
  })

  it('lists GL snapshots newest first and agrees with the trial balance of that moment', () => {
    const order = q.glSnapshots(state).map((row) => `${row.batch_kind}/${row.branch_code}/${row.gl_code}/${row.currency}`)
    expect(order).toEqual(order.toSorted())
    expect(new Set(q.glSnapshots(state).map((row) => row.batch_kind))).toEqual(new Set(['EOD', 'EOM']))
    // One branch in balance: debits minus credits add up to zero in every currency.
    const net = (kind: string, branch: string) => q.glSnapshots(state, { kind, branch, currency: 'IDR' }).reduce((sum, row) => sum + BigInt(row.closing_balance.replace('.', '')), 0n)
    expect(['001', '002', '003'].flatMap((branch) => [net('EOD', branch), net('EOM', branch)])).toEqual([0n, 0n, 0n, 0n, 0n, 0n])
    // The till closed 10,000 short: 1,910,000,000 of the vault and 99,990,000 counted.
    expect(q.glSnapshots(state, { businessDate: '2026-01-30', kind: 'EOD', branch: '001', gl: '1010', currency: 'IDR' })).toEqual([
      { business_date: '2026-01-30', batch_kind: 'EOD', branch_code: '001', gl_code: '1010', currency: 'IDR', closing_balance: '2009990000.00' },
    ])
    expect(q.glSnapshots(state, { businessDate: '2026-02-02' })).toEqual([])
  })

  it('lists the history of rates by date and currency', () => {
    const history = (filter = {}) => q.fxRateHistory(createEngine().state, filter)
    const keys = (rows: ReturnType<typeof history>) => rows.map((row) => `${row.rate_date} ${row.currency}`)
    expect(keys(history({ from: '2026-01-29' }))).toEqual(['2026-01-30 EUR', '2026-01-30 SGD', '2026-01-30 USD', '2026-01-29 EUR', '2026-01-29 SGD', '2026-01-29 USD'])
    expect(keys(history({ currency: 'USD', to: '2026-01-29' })).slice(0, 2)).toEqual(['2026-01-29 USD', '2026-01-28 USD'])
    expect(history({ currency: 'USD', from: '2026-01-28', to: '2026-01-28' })).toEqual([{ currency: 'USD', rate_date: '2026-01-28', buy_rate: '16640.000000', mid_rate: '16740.000000', sell_rate: '16840.000000' }])
    expect(history({ from: '2026-02-01' })).toEqual([])
  })
})
