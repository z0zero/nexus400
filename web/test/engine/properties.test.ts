// @vitest-environment node
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { CommandRequest, OperationCode, SimulationEngine } from '@/engine'
import { glBalances } from '@/engine/journal'
import { formatMoney, parseMoney } from '@/engine/money'
import { reconciliationChecks } from '@/engine/queries'
import { batch, businessState, createEngine } from './helpers'

const usable = ['001400000001', '001400000002', '001400000003', '001410000001', '002400000001', '003410000001', '003400000001']
// Dormant, restricted, foreign currency, term deposit, loan and missing accounts.
const awkward = ['001400000006', '001400000007', '001420000001', '002420000001', '001500000001', '001700000001', '404404404404']
const anyAccount = fc.oneof({ weight: 9, arbitrary: fc.constantFrom(...usable) }, { weight: 1, arbitrary: fc.constantFrom(...awkward) })
const amount = fc.oneof(
  { weight: 12, arbitrary: fc.integer({ min: 1, max: 3_000_000 }).map(String) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 900_000_000 }).map(String) },
  { weight: 1, arbitrary: fc.constantFrom('0', '-1', '10.55', '0.01', 'abc', '', '99999999999999') },
)
const teller = fc.oneof({ weight: 9, arbitrary: fc.constantFrom('TELLER01', 'TELLER01', 'HEADTLR01', 'TELLER21', 'TELLER31') }, { weight: 1, arbitrary: fc.constant('AUDITOR01') })

const command = <P>(operation: OperationCode, userId: fc.Arbitrary<string>, payload: fc.Arbitrary<P>, channel = 'TELLER') =>
  fc.record({ operation: fc.constant(operation), userId, channel: fc.constant(channel), payload })

const anyCommand = fc.oneof(
  command('TRANSFER_INTERNAL', teller, fc.record({ fromAccountNo: anyAccount, toAccountNo: anyAccount, amount })),
  command('CASH_DEPOSIT', teller, fc.record({ accountNo: anyAccount, amount })),
  command('CASH_WITHDRAWAL', teller, fc.record({ accountNo: anyAccount, amount })),
  command('ATM_WITHDRAWAL', fc.constant('SVCCHNL'), fc.record({ accountNo: anyAccount, amount, terminalId: fc.constant('ATM-1') }), 'ATM'),
  command('TILL_OPEN', teller, fc.record({ amount })),
  command('TILL_CLOSE', teller, fc.record({ countedAmount: amount })),
  command('HOLD_PLACE', fc.constant('CSR01'), fc.record({ accountNo: anyAccount, amount, reason: fc.constant('property') })),
  command('HOLD_RELEASE', fc.constant('CSR01'), fc.record({ holdId: fc.constantFrom('HD1', 'HD2') })),
  command('VA_OPEN', fc.constantFrom('CSR01', 'CSR21'), fc.record({ accountNo: anyAccount, name: fc.constant('property') })),
  command('VA_CLOSE', fc.constantFrom('CSR01', 'CSR21'), fc.record({ vaNo: fc.constantFrom('88001000000001', '88001000000002') })),
  command('LOAN_REPAY', teller, fc.record({ loanAccountNo: fc.constant('001700000001'), fromAccountNo: anyAccount })),
  command('LOAN_PAYOFF', fc.constantFrom('TELLER01', 'LOANOFC01'), fc.record({ loanAccountNo: fc.constant('001700000001'), fromAccountNo: anyAccount })),
  command('GL_JOURNAL', fc.constant('FINANCE01'), amount.map((value) => ({
    narrative: 'property', lines: [{ branch: '001', gl: '5900', currency: 'IDR', drCr: 'D' as const, amount: value }, { branch: '002', gl: '2990', currency: 'IDR', drCr: 'C' as const, amount: value }],
  }))),
  command('BILL_PAYMENT', teller, fc.record({ billerCode: fc.constantFrom('PWR01', 'NONE'), billReference: fc.constant('B1'), fromAccountNo: anyAccount, amount })),
  command('VA_PAYMENT', teller, fc.record({ vaNo: fc.constant('88003000000001'), fromAccountNo: anyAccount, amount })),
  command('EXTERNAL_TRANSFER', teller, fc.record({
    rail: fc.constantFrom('BIFAST', 'SKNBI'), fromAccountNo: anyAccount, toBank: fc.constant('BANK-B'), toAccountNo: fc.constantFrom('1000', '1999', '1888'), beneficiaryName: fc.constant('Synthetic Person'), amount,
  })),
  command('INCOMING_CREDIT', fc.constant('SVCCHNL'), fc.record({ rail: fc.constant('BIFAST'), toAccountNo: anyAccount, amount, senderBank: fc.constant('BANK-C'), senderName: fc.constant('Synthetic Sender') }), 'RAIL'),
  command('FX_DEAL', teller, fc.constantFrom(['001400000001', '001420000001'], ['001420000001', '001400000001'], ['002400000001', '002420000001'], ['001400000001', '001400000002']).chain(([from = '', to = '']) =>
    fc.record({ fromAccountNo: fc.constant(from), toAccountNo: fc.constant(to), foreignAmount: fc.constantFrom('1.00', '12.34', '250.00') }))),
  command('TD_OPEN', teller, fc.record({ fromAccountNo: anyAccount, productCode: fc.constantFrom('TD-01M', 'TD-01M', 'SAV-REG'), amount: fc.constantFrom('8000000', '10000000', '5'), instruction: fc.constantFrom('PAYOUT', 'ROLLOVER_ALL') })),
  command('REVERSAL', teller, fc.record({ reference: fc.integer({ min: 40015, max: 40040 }).map((no) => `NX${no}`), reason: fc.constant('property') })),
  command('APPROVE', fc.constantFrom('HEADTLR01', 'BRMGR01', 'BRMGR21', 'BRMGR31', 'FINANCE02'), fc.record({ approvalId: fc.integer({ min: 1, max: 3 }).map((no) => `AP${no}`) })),
)
const session = fc.array(anyCommand, { minLength: 1, maxLength: 30, size: 'max' })
const requests = (commands: readonly Omit<CommandRequest, 'requestKey'>[]): CommandRequest[] => commands.map((item, index) => ({ ...item, requestKey: `property-${index}` }))

function expectSoundBooks(engine: SimulationEngine): void {
  const perCurrency = new Map<string, bigint>()
  const perBranch = new Map<string, bigint>()
  for (const [key, value] of glBalances(engine.state)) {
    const [branch, , currency = ''] = key.split('/')
    perCurrency.set(currency, (perCurrency.get(currency) ?? 0n) + value)
    perBranch.set(`${branch}/${currency}`, (perBranch.get(`${branch}/${currency}`) ?? 0n) + value)
  }
  expect([...perCurrency.values(), ...perBranch.values()].every((net) => net === 0n)).toBe(true)
  expect(reconciliationChecks(engine.state).filter((check) => check.result !== 'PASS')).toEqual([])
  expect(Object.values(engine.state.accounts).filter((account) => parseMoney(account.ledgerBalance) < 0n)).toEqual([])
}

describe('any session of commands', () => {
  it('keeps every currency and branch balanced, subledgers equal to the GL and no deposit negative', async () => {
    const accepted = new Map<string, number>()
    await fc.assert(fc.property(session, (commands) => {
      const engine = createEngine()
      for (const request of requests(commands)) {
        const before = businessState(engine.state)
        const audited = engine.state.audit.length
        const result = engine.execute(request)
        expect(result.error?.symbol).not.toBe('INTERNAL_ERROR')
        expect(engine.state.audit.length).toBe(audited + 1)
        // The adapter always answers here, so an order that stays SENT would be a hidden failure.
        expect(Object.values(engine.state.orders).filter((order) => order.status === 'SENT')).toEqual([])
        if (result.status === 'REJECTED' || result.status === 'FAILED') expect(businessState(engine.state)).toEqual(before)
        else accepted.set(request.operation, (accepted.get(request.operation) ?? 0) + 1)
      }
      expectSoundBooks(engine)
    }), { numRuns: 120 })
    // Guards against a generator that only produces refused commands.
    expect([...accepted.values()].reduce((total, count) => total + count, 0)).toBeGreaterThan(400)
    expect(accepted.size).toBeGreaterThan(10)
  })

  it('changes nothing when every accepted request is sent again', async () => {
    await fc.assert(fc.property(session, (commands) => {
      const engine = createEngine()
      const sent = requests(commands).map((request) => ({ request, result: engine.execute(request) })).filter(({ result }) => result.error === null)
      const before = businessState(engine.state)
      for (const { request, result } of sent) expect(engine.execute(request)).toEqual({ ...result, replayed: true })
      expect(businessState(engine.state)).toEqual(before)
    }), { numRuns: 60 })
  })

  it('leaves no trace of a command that a fault stopped', async () => {
    await fc.assert(fc.property(session, fc.constantFrom('AFTER_DEBIT' as const, 'BEFORE_COMMIT' as const), (commands, point) => {
      const engine = createEngine()
      for (const request of requests(commands)) {
        const before = businessState(engine.state)
        engine.setFault(point)
        const stopped = engine.execute(request)
        if (stopped.error) expect(businessState(engine.state)).toEqual(before)
        engine.setFault(null)
        engine.execute(request)
      }
      expectSoundBooks(engine)
    }), { numRuns: 60 })
  })

  it('stays sound through end of day, month end and start of day', async () => {
    await fc.assert(fc.property(session, (commands) => {
      const engine = createEngine()
      requests(commands).forEach((request) => engine.execute(request))
      for (const till of Object.values(engine.state.tills).filter((item) => item.status === 'OPEN')) {
        engine.execute({ operation: 'TILL_CLOSE', userId: till.userId, channel: 'TELLER', payload: { countedAmount: formatMoney(parseMoney(till.opening) + parseMoney(till.cashIn) - parseMoney(till.cashOut)) }, requestKey: `close-${till.tillId}-x` })
      }
      for (const [kind, date] of [['EOD', '2026-01-30'], ['EOM', '2026-01-30'], ['SOD', '2026-02-02']] as const) expect(batch(engine, kind, date).status).toBe('COMPLETED')
      expectSoundBooks(engine)
    }), { numRuns: 40 })
  })
})
