// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { OperationCode, SimulationEngine } from '@/engine'
import { formatMoney, parseMoney } from '@/engine/money'
import type { EngineState } from '@/engine/types'
import { approve, balance, batch, createEngine, outcome, run } from './helpers'

const DINA = '001400000001'
const RAKA = '001400000002'
const TIRTA_GIRO = '001410000001'
const BIMA_002 = '002400000001'
const DINA_DEPOSIT = '001500000001'
const RAKA_LOAN = '001700000001'
const reason = 'Customer request'

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }
/** Changes a few fields that no operation can set directly. */
function altered(engine: SimulationEngine, change: (state: Mutable<EngineState>) => void): SimulationEngine {
  const snapshot = JSON.parse(engine.snapshot()) as { state: Mutable<EngineState> }
  change(snapshot.state)
  engine.restore(JSON.stringify(snapshot))
  return engine
}

/** Runs the period end, so the business date is 2026-02-02: maturity of the deposit, first instalment of the loan. */
function atFirstDueDate(engine: SimulationEngine): SimulationEngine {
  run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000' })
  for (const [kind, date] of [['EOD', '2026-01-30'], ['EOM', '2026-01-30'], ['SOD', '2026-02-02']] as const) expect(outcome(batch(engine, kind, date))).toBe('COMPLETED')
  return engine
}

describe('virtual accounts', () => {
  it('numbers them per branch and never uses a number again', () => {
    const engine = createEngine()
    expect(run(engine, 'CSR01', 'VA_OPEN', { accountNo: DINA, name: 'Invoices' })).toMatchObject({ status: 'COMPLETED', result: { vaNo: '88001000000002' } })
    expect(run(engine, 'CSR21', 'VA_OPEN', { accountNo: BIMA_002, name: 'Invoices' }).result?.vaNo).toBe('88002000000001')
    expect(run(engine, 'CSR01', 'VA_CLOSE', { vaNo: '88001000000002' })).toMatchObject({ status: 'COMPLETED', result: { vaNo: '88001000000002' } })
    expect(outcome(run(engine, 'CSR01', 'VA_CLOSE', { vaNo: '88001000000002' }))).toBe('VA_NOT_FOUND')
    expect(outcome(run(engine, 'TELLER01', 'VA_PAYMENT', { vaNo: '88001000000002', fromAccountNo: RAKA, amount: '1000' }))).toBe('VA_NOT_FOUND')
    expect(run(engine, 'CSR01', 'VA_OPEN', { accountNo: DINA, name: 'Invoices' }).result?.vaNo).toBe('88001000000003')
  })

  it.each([
    ['CSR01', '404404404404', 'ACCOUNT_NOT_FOUND'],
    ['CSR01', '002420000001', 'BRANCH_SCOPE'],
    ['CSR01', DINA_DEPOSIT, 'PRODUCT_NOT_ELIGIBLE'],
    ['CSR01', '001400000006', 'ACCOUNT_DORMANT'],
    ['CSR01', '001420000001', 'CURRENCY_MISMATCH'],
  ])('%s opening one for %s gives %s', (userId, accountNo, expected) => {
    expect(outcome(run(createEngine(), userId, 'VA_OPEN', { accountNo, name: 'Invoices' }))).toBe(expected)
  })

  it('blocks the closing of its account only while it is active', () => {
    const engine = createEngine()
    const close = () => outcome(run(engine, 'CSR01', 'ACCOUNT_CLOSE', { accountNo: TIRTA_GIRO, payoutAccountNo: DINA, reason }))
    expect(close()).toBe('BALANCE_NOT_ZERO')
    run(engine, 'CSR01', 'VA_CLOSE', { vaNo: '88001000000001' })
    expect(close()).toBe('PENDING_APPROVAL')
  })
})

describe('branch rule for account services', () => {
  it.each([
    ['ACCOUNT_RESTRICT', { accountNo: DINA, restriction: 'ALL', reason }],
    ['ACCOUNT_REACTIVATE', { accountNo: '001400000006', reason }],
    ['ACCOUNT_CLOSE', { accountNo: DINA, reason }],
    // The branch comes before the kind of the account.
    ['ACCOUNT_CLOSE', { accountNo: RAKA_LOAN, reason }],
    ['HOLD_PLACE', { accountNo: DINA, amount: '1000', reason }],
    ['VA_CLOSE', { vaNo: '88001000000001' }],
    ['TD_BREAK', { accountNo: DINA_DEPOSIT, reason }],
    ['TD_BREAK', { accountNo: DINA, reason }],
    ['TD_INSTRUCTION', { accountNo: DINA_DEPOSIT, instruction: 'PAYOUT' }],
  ] as const)('%s of another branch is refused', (operation, payload) => {
    expect(outcome(run(createEngine(), 'CSR21', operation, payload))).toBe('BRANCH_SCOPE')
  })

  it('releases a hold only after approval and only in its branch', () => {
    const engine = createEngine()
    const holdId = String(run(engine, 'CSR01', 'HOLD_PLACE', { accountNo: DINA, amount: '1000000', reason }).result?.holdId)
    expect(outcome(run(engine, 'CSR21', 'HOLD_RELEASE', { holdId }))).toBe('BRANCH_SCOPE')
    const pending = run(engine, 'CSR01', 'HOLD_RELEASE', { holdId })
    expect(pending.status).toBe('PENDING_APPROVAL')
    expect(engine.state.approvals[pending.approvalId ?? '']).toMatchObject({ amount: null, currency: null })
    expect(engine.state.holds[holdId]?.status).toBe('ACTIVE')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('COMPLETED')
    expect(engine.state.holds[holdId]?.status).toBe('RELEASED')
    expect(outcome(run(engine, 'CSR01', 'HOLD_RELEASE', { holdId }))).toBe('HOLD_NOT_FOUND')
  })
})

describe('closing an account', () => {
  const close = (engine: SimulationEngine, accountNo: string) => run(engine, 'CSR01', 'ACCOUNT_CLOSE', { accountNo, payoutAccountNo: '001400000003', reason })

  it('asks for authority over the payout', () => {
    const engine = createEngine()
    expect(engine.state.approvals[close(engine, '001400000005').approvalId ?? '']).toMatchObject({ amount: '1000000.00', currency: 'IDR' })
    const rich = altered(createEngine(), (state) => Object.assign(state.accounts['001400000005'] ?? {}, { ledgerBalance: '5000000001.00' }))
    // A branch manager decides up to 5,000,000,000.
    expect(outcome(approve(rich, 'BRMGR01', close(rich, '001400000005')))).toBe('AUTHORITY_INSUFFICIENT')
  })
})

describe('customers and deposits', () => {
  it('deactivates a customer only after the last account is closed', () => {
    const engine = createEngine()
    const deactivate = () => outcome(run(engine, 'CSR01', 'CIF_UPDATE', { cifNo: '0010000005', status: 'INACTIVE' }))
    expect(deactivate()).toBe('CUSTOMER_HAS_ACCOUNTS')
    const closing = run(engine, 'CSR01', 'ACCOUNT_CLOSE', { accountNo: '001400000005', payoutAccountNo: '001400000003', reason })
    expect(outcome(approve(engine, 'BRMGR01', closing))).toBe('POSTED')
    expect(deactivate()).toBe('COMPLETED')
    const open = () => outcome(run(engine, 'CSR01', 'ACCOUNT_OPEN', { cifNo: '0010000005', productCode: 'SAV-REG', branch: '001', currency: 'IDR' }))
    expect(open()).toBe('CUSTOMER_INACTIVE')
    expect(outcome(run(engine, 'CSR01', 'CIF_UPDATE', { cifNo: '0010000005', status: 'ACTIVE' }))).toBe('COMPLETED')
    expect(open()).toBe('COMPLETED')
  })

  it('replaces the maturity instruction and follows it at maturity', () => {
    const engine = createEngine()
    expect(outcome(run(engine, 'CSR01', 'TD_INSTRUCTION', { accountNo: DINA, instruction: 'PAYOUT' }))).toBe('TD_NOT_ACTIVE')
    expect(run(engine, 'CSR01', 'TD_INSTRUCTION', { accountNo: DINA_DEPOSIT, instruction: 'PAYOUT' })).toMatchObject({ status: 'COMPLETED', reference: null, result: { accountNo: DINA_DEPOSIT } })
    atFirstDueDate(engine)
    expect(engine.state.termDeposits[DINA_DEPOSIT]?.status).toBe('MATURED')
  })
})

describe('loans', () => {
  it('refuses a settlement account that cannot be debited', () => {
    const payload = { cifNo: '0010000007', productCode: 'LN-ANN', principal: '5000000', termMonths: 12, settlementAccountNo: '001400000007' }
    expect(run(createEngine(), 'LOANOFC01', 'LOAN_ORIGINATE', payload).error).toMatchObject({ symbol: 'ACCOUNT_RESTRICTED', field: 'settlementAccountNo' })
  })

  it('compares the total debited with the authority of the maker', () => {
    const engine = createEngine()
    const loan = { cifNo: '0010000002', productCode: 'LN-ANN', principal: '60000000', termMonths: 12, settlementAccountNo: RAKA }
    const loanAccountNo = String(approve(engine, 'BRMGR01', run(engine, 'LOANOFC01', 'LOAN_ORIGINATE', loan)).result?.accountNo)
    // On the day of disbursement a payoff costs the principal only, and 50,000,000 is the authority of a loan officer.
    const pending = run(engine, 'LOANOFC01', 'LOAN_PAYOFF', { loanAccountNo, fromAccountNo: RAKA })
    expect(pending.status).toBe('PENDING_APPROVAL')
    expect(engine.state.approvals[pending.approvalId ?? '']).toMatchObject({ amount: '60000000.00', currency: 'IDR' })
    expect(outcome(approve(engine, 'HEADTLR01', pending))).toBe('POSTED')
    // 7,800,000 + 60,000,000 - 600,000 fee - 60,000,000
    expect(balance(engine, RAKA)).toBe('7200000.00')
  })

  it('takes principal and interest of the oldest due instalment', () => {
    const engine = atFirstDueDate(createEngine())
    const before = parseMoney(balance(engine, RAKA) ?? '')
    expect(outcome(run(engine, 'LOANOFC01', 'LOAN_REPAY', { loanAccountNo: RAKA_LOAN, fromAccountNo: RAKA }))).toBe('POSTED')
    expect(before - parseMoney(balance(engine, RAKA) ?? '')).toBe(parseMoney('1066185.00'))
  })

  // The first instalment is 18 days late: 1,066,185 * 5 * 18 / 36500 = 2,629 penalty, 1,068,814 in all. The second costs 1,066,185.
  it.each([
    ['1068813.00', ['DUE', 'DUE'], '1068813.00'],
    ['1068814.00', ['PAID', 'DUE'], '0.00'],
    ['2134999.00', ['PAID', 'PAID'], '0.00'],
  ])('with %s on the account it collects no later instalment before an earlier one', (available, expected, left) => {
    const seeded = altered(createEngine(), (state) => {
      const second = state.loans[RAKA_LOAN]?.instalments[1]
      if (second) second.dueDate = '2026-02-02'
    })
    const engine = altered(atFirstDueDate(seeded), (state) => {
      const first = state.loans[RAKA_LOAN]?.instalments[0]
      if (first) first.recognisedOn = '2026-01-15'
    })
    const amount = formatMoney(parseMoney(balance(engine, RAKA) ?? '') - parseMoney(available))
    expect(outcome(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: RAKA, toAccountNo: DINA, amount }))).toBe('POSTED')
    expect(outcome(batch(engine, 'EOD', '2026-02-02'))).toBe('COMPLETED')
    expect(engine.state.loans[RAKA_LOAN]?.instalments.slice(0, 2).map((item) => item.status)).toEqual(expected)
    expect(balance(engine, RAKA)).toBe(left)
  })
})

describe('dormancy', () => {
  // On 2026-01-30 the day number of 2025-02-05 is 360 and of 2021-02-26 it is 1800.
  it.each([
    ['2025-02-05', 'ACTIVE'],
    ['2025-02-04', 'INACTIVE'],
    ['2021-02-26', 'INACTIVE'],
    ['2021-02-25', 'DORMANT'],
  ])('counts the last transaction date %s as day 1 and gives %s', (lastCustomerTxnOn, expected) => {
    const engine = altered(createEngine(), (state) => Object.assign(state.accounts['002400000002'] ?? {}, { lastCustomerTxnOn }))
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000' })
    expect(outcome(batch(engine, 'EOD', '2026-01-30'))).toBe('COMPLETED')
    expect(engine.state.accounts['002400000002']?.status).toBe(expected)
  })
})

describe('a number that every object of the language knows', () => {
  const NAMES = ['constructor', 'toString', '__proto__']
  const CASES: readonly [string, OperationCode, (id: string) => object, string][] = [
    ['TELLER01', 'TRANSFER_INTERNAL', (id) => ({ fromAccountNo: id, toAccountNo: RAKA, amount: '1000' }), 'ACCOUNT_NOT_FOUND'],
    ['TELLER01', 'CASH_DEPOSIT', (id) => ({ accountNo: id, amount: '1000' }), 'ACCOUNT_NOT_FOUND'],
    ['TELLER01', 'LOAN_REPAY', (id) => ({ loanAccountNo: id, fromAccountNo: DINA }), 'ACCOUNT_NOT_FOUND'],
    ['TELLER01', 'LOAN_PAYOFF', (id) => ({ loanAccountNo: id, fromAccountNo: DINA }), 'ACCOUNT_NOT_FOUND'],
    ['TELLER01', 'VA_PAYMENT', (id) => ({ vaNo: id, fromAccountNo: RAKA, amount: '1000' }), 'VA_NOT_FOUND'],
    ['TELLER01', 'BILL_PAYMENT', (id) => ({ fromAccountNo: DINA, billerCode: id, billReference: 'SYN-1', amount: '1000' }), 'BILLER_NOT_FOUND'],
    ['TELLER01', 'QRIS_PAYMENT', (id) => ({ fromAccountNo: DINA, merchantId: id, amount: '1000' }), 'MERCHANT_NOT_FOUND'],
    ['CSR01', 'VA_OPEN', (id) => ({ accountNo: id, name: 'Invoices' }), 'ACCOUNT_NOT_FOUND'],
    ['CSR01', 'VA_CLOSE', (id) => ({ vaNo: id }), 'VA_NOT_FOUND'],
    ['CSR01', 'HOLD_RELEASE', (id) => ({ holdId: id }), 'HOLD_NOT_FOUND'],
    ['CSR01', 'CIF_UPDATE', (id) => ({ cifNo: id, email: 'a@example.invalid' }), 'CUSTOMER_NOT_FOUND'],
    ['HEADTLR01', 'APPROVE', (id) => ({ approvalId: id }), 'APPROVAL_NOT_FOUND'],
    ['HEADTLR01', 'TILL_CLOSE', (id) => ({ countedAmount: '0', tellerId: id }), 'TILL_NOT_OPEN'],
    ['BACKOFC01', 'ORDER_RESOLVE', (id) => ({ orderId: id, outcome: 'SETTLED' }), 'ORDER_NOT_FOUND'],
    ['BACKOFC01', 'RISK_DISPOSITION', (id) => ({ flagId: id, disposition: 'CLEARED', note: reason }), 'RISK_FLAG_NOT_OPEN'],
    ['BACKOFC01', 'SUSPENSE_RESOLVE', (id) => ({ suspenseId: id, action: 'RETURN' }), 'SUSPENSE_NOT_OPEN'],
    ['BACKOFC01', 'EXCEPTION_RESOLVE', (id) => ({ exceptionId: id, note: reason }), 'EXCEPTION_NOT_OPEN'],
    ['ADMIN01', 'PARAMETER_UPDATE', (id) => ({ key: id, value: '1', reason }), 'VALIDATION_FAILED'],
  ]
  it.each(CASES)('%s finds nothing with %s', (user, operation, payload, symbol) => {
    const engine = createEngine()
    for (const id of NAMES) expect([id, outcome(run(engine, user, operation, payload(id) as never))]).toEqual([id, symbol])
  })
  it.each(['constructor.', '__proto__', '__defineGetter__'])('%s as a request key posts once', (key) => {
    const engine = createEngine()
    const send = () => run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '1000' }, { key })
    const { reference } = send()
    expect(send()).toMatchObject({ status: 'POSTED', replayed: true, reference })
    expect(Object.hasOwn(engine.state.requests, key)).toBe(true)
  })
})
