// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { SimulationEngine, SNAPSHOT_LIMIT, snapshotUsage } from '@/engine'
import { batchStepNames } from '@/engine/queries'
import { approve, balance, batch, createEngine, outcome, run } from './helpers'

const DINA = '001400000001'
const DINA_USD = '001420000001'
const BIMA_USD = '002420000001'
const external = { rail: 'BIFAST' as const, fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '7700001', beneficiaryName: 'Synthetic Person', amount: '100000' }
const reason = 'Correction'

describe('tills', () => {
  it('opens with cash of the branch vault and asks above the authority of the teller', () => {
    const engine = createEngine()
    // The vault of branch 003 holds 1,500,000,000.
    expect(outcome(run(engine, 'HEADTLR31', 'TILL_OPEN', { amount: '1500000000.01' }))).toBe('AMOUNT_SCALE')
    expect(outcome(run(engine, 'HEADTLR31', 'TILL_OPEN', { amount: '1500000001' }))).toBe('VAULT_INSUFFICIENT_CASH')
    const small = run(engine, 'TELLER31', 'TILL_OPEN', { amount: '50000001' })
    const large = run(engine, 'HEADTLR31', 'TILL_OPEN', { amount: '1500000000' })
    expect([small.status, large.status]).toEqual(['PENDING_APPROVAL', 'PENDING_APPROVAL'])
    expect(outcome(approve(engine, 'BRMGR31', large))).toBe('POSTED')
    expect(outcome(approve(engine, 'BRMGR31', small))).toBe('VAULT_INSUFFICIENT_CASH')
    expect(engine.state.approvals[small.approvalId ?? '']?.status).toBe('PENDING')
    expect(outcome(run(engine, 'TELLER21', 'TILL_OPEN', { amount: '50000000' }))).toBe('POSTED')
    expect(outcome(run(engine, 'TELLER21', 'TILL_OPEN', { amount: '9000000000' }))).toBe('TILL_ALREADY_OPEN')
  })

  it.each([['50000000', 'POSTED'], ['49999999', 'PENDING_APPROVAL'], ['150000000', 'POSTED'], ['150000001', 'PENDING_APPROVAL']])('closing 100,000,000 with %s counted gives %s', (countedAmount, expected) => {
    expect(outcome(run(createEngine(), 'TELLER01', 'TILL_CLOSE', { countedAmount }))).toBe(expected)
  })

  it('lets a head teller of the branch close the till of a colleague', () => {
    const engine = createEngine()
    const close = (userId: string, tellerId: string) => outcome(run(engine, userId, 'TILL_CLOSE', { countedAmount: '100000000', tellerId }))
    expect(close('TELLER02', 'TELLER01')).toBe('FORBIDDEN')
    expect(close('HEADTLR01', 'TELLER02')).toBe('TILL_NOT_OPEN')
    expect(close('HEADTLR21', 'TELLER01')).toBe('BRANCH_SCOPE')
    expect(run(engine, 'HEADTLR01', 'TILL_CLOSE', { countedAmount: '100000000', tellerId: 'TELLER01' }).error).toBeNull()
    expect(Object.values(engine.state.tills).map((till) => [till.userId, till.status])).toEqual([['TELLER01', 'CLOSED']])
  })

  it('asks for more authority when the difference grew since the request', () => {
    const engine = createEngine()
    const pending = run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '0' })
    expect(engine.state.approvals[pending.approvalId ?? '']?.amount).toBe('100000000.00')
    for (let count = 0; count < 4; count += 1) expect(outcome(run(engine, 'TELLER01', 'CASH_DEPOSIT', { accountNo: DINA, amount: '45000000' }))).toBe('POSTED')
    // The difference is now 280,000,000 and a head teller may decide up to 250,000,000.
    expect(outcome(approve(engine, 'HEADTLR01', pending))).toBe('AUTHORITY_INSUFFICIENT')
    expect(engine.state.approvals[pending.approvalId ?? '']?.status).toBe('PENDING')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('POSTED')
  })

  it('never moves the cash of an approved request to a later till', () => {
    const engine = createEngine()
    const pending = run(engine, 'TELLER01', 'CASH_DEPOSIT', { accountNo: DINA, amount: '60000000' })
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000' })
    expect(outcome(run(engine, 'TELLER01', 'TILL_OPEN', { amount: '10000000' }))).toBe('POSTED')
    expect(outcome(approve(engine, 'HEADTLR01', pending))).toBe('TILL_NOT_OPEN')
    expect(balance(engine, DINA)).toBe('12500000.00')
  })
})

describe('channels and limits', () => {
  it.each([
    ['SVCCHNL', 'ATM', 'TRANSFER_INTERNAL', 'VALIDATION_FAILED'],
    ['SVCCHNL', 'TELLER', 'TRANSFER_INTERNAL', 'VALIDATION_FAILED'],
    ['SVCCHNL', 'RAIL', 'TRANSFER_INTERNAL', 'VALIDATION_FAILED'],
    ['TELLER01', 'WEB', 'TRANSFER_INTERNAL', 'VALIDATION_FAILED'],
    ['SVCCHNL', 'WEB', 'TRANSFER_INTERNAL', 'POSTED'],
    ['TELLER01', '5250', 'TRANSFER_INTERNAL', 'POSTED'],
  ] as const)('%s on %s: %s gives %s', (userId, channel, operation, expected) => {
    expect(outcome(run(createEngine(), userId, operation, { fromAccountNo: DINA, toAccountNo: '001400000002', amount: '1000' }, { channel }))).toBe(expected)
  })

  it('allows nothing on a customer channel in a currency without a limit', () => {
    const payload = { fromAccountNo: DINA_USD, toAccountNo: BIMA_USD, amount: '10' }
    expect(outcome(run(createEngine(), 'SVCCHNL', 'TRANSFER_INTERNAL', payload, { channel: 'MOBILE' }))).toBe('LIMIT_TXN_EXCEEDED')
    expect(outcome(run(createEngine(), 'TELLER01', 'TRANSFER_INTERNAL', payload))).toBe('POSTED')
  })
})

describe('reversal roles', () => {
  it('leaves manual journals to finance and everything else to the other roles', () => {
    const engine = createEngine()
    const lines = [{ branch: '001', gl: '5900', currency: 'IDR', drCr: 'D' as const, amount: '1000' }, { branch: '001', gl: '2990', currency: 'IDR', drCr: 'C' as const, amount: '1000' }]
    const manual = approve(engine, 'FINANCE02', run(engine, 'FINANCE01', 'GL_JOURNAL', { narrative: 'Manual entry', lines })).reference ?? ''
    const transfer = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '001400000002', amount: '1000' }).reference ?? ''
    const reverse = (userId: string, reference: string) => run(engine, userId, 'REVERSAL', { reference, reason })
    expect(['BACKOFC01', 'TELLER01', 'TELLER21'].map((userId) => outcome(reverse(userId, manual)))).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN'])
    expect(outcome(reverse('FINANCE01', transfer))).toBe('FORBIDDEN')

    const ofTransfer = reverse('BACKOFC01', transfer)
    expect(outcome(approve(engine, 'FINANCE01', ofTransfer))).toBe('AUTHORITY_INSUFFICIENT')
    expect(outcome(approve(engine, 'HEADTLR01', ofTransfer))).not.toBe('AUTHORITY_INSUFFICIENT')

    const ofManual = reverse('FINANCE01', manual)
    expect(engine.state.approvals[ofManual.approvalId ?? '']?.amount).toBeNull()
    expect(outcome(approve(engine, 'BACKOFC02', ofManual))).toBe('AUTHORITY_INSUFFICIENT')
    expect(outcome(approve(engine, 'FINANCE02', ofManual))).toBe('POSTED')
    expect(outcome(reverse('BACKOFC01', manual))).toBe('ALREADY_REVERSED')
  })
})

describe('payment orders', () => {
  it('never lets the maker resolve the order', () => {
    const engine = createEngine()
    run(engine, 'BACKOFC01', 'EXTERNAL_TRANSFER', { ...external, toAccountNo: '7700888' })
    run(engine, 'BACKOFC01', 'EXTERNAL_TRANSFER', external)
    const resolve = (userId: string, orderId: string) => outcome(run(engine, userId, 'ORDER_RESOLVE', { orderId, outcome: 'SETTLED' }))
    expect([resolve('BACKOFC01', 'PO9'), resolve('BACKOFC01', 'PO1'), resolve('BACKOFC01', 'PO2')]).toEqual(['ORDER_NOT_FOUND', 'SELF_APPROVAL_FORBIDDEN', 'SELF_APPROVAL_FORBIDDEN'])
    expect([resolve('BACKOFC02', 'PO1'), resolve('BACKOFC02', 'PO2')]).toEqual(['POSTED', 'ORDER_NOT_IN_DOUBT'])
  })

  it('keeps the order SENT when the answer of the rail cannot commit', () => {
    let left = Number.POSITIVE_INFINITY
    const seen = new Set<string>()
    for (let failing = 1; failing <= 12; failing += 1) {
      left = Number.POSITIVE_INFINITY
      const engine = SimulationEngine.fromCoreSeed({
        clock: () => {
          if ((left -= 1) === 0) throw new Error('no clock')
          return Date.UTC(2026, 0, 30, 2)
        },
      })
      const journals = engine.state.journals.length
      left = failing
      let status = 'thrown'
      try {
        const result = run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', external)
        status = `${result.status} ${String(result.result?.orderStatus)}`
      } catch {
        // The clock failed again while the failure was recorded.
      }
      left = Number.POSITIVE_INFINITY
      const added = engine.state.journals.length - journals
      expect([added, engine.state.orders.PO1?.status]).toEqual(status === 'POSTED SETTLED' ? [2, 'SETTLED'] : status === 'POSTED SENT' ? [1, 'SENT'] : [0, undefined])
      seen.add(status)
    }
    expect([...seen]).toEqual(expect.arrayContaining(['POSTED SENT', 'POSTED SETTLED']))
  })
})

describe('rates and parameters', () => {
  const rate = { currency: 'USD', rateDate: '2026-01-30', buy: '16700', mid: '16800.5', sell: '16900.123456' }

  it('replaces the rate of the day after approval and uses it', () => {
    const engine = createEngine()
    const known = engine.state.fxRates.length
    const pending = run(engine, 'FINANCE01', 'FX_RATE_SET', rate)
    expect(pending.status).toBe('PENDING_APPROVAL')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('AUTHORITY_INSUFFICIENT')
    expect(outcome(approve(engine, 'FINANCE02', pending))).toBe('COMPLETED')
    expect(engine.state.fxRates.filter((item) => item.currency === 'USD' && item.rateDate === '2026-01-30')).toEqual([{ currency: 'USD', rateDate: '2026-01-30', buy: '16700.000000', mid: '16800.500000', sell: '16900.123456' }])
    expect(engine.state.fxRates.length - known).toBeLessThanOrEqual(1)
    // The bank buys 100 USD at 16,700.
    expect(outcome(run(engine, 'TELLER01', 'FX_DEAL', { fromAccountNo: DINA_USD, toAccountNo: DINA, foreignAmount: '100' }))).toBe('POSTED')
    expect(balance(engine, DINA)).toBe('14170000.00')
  })

  it.each([
    ['a missing currency', { currency: 'JPY' }], ['the base currency', { currency: 'IDR' }], ['a later date', { rateDate: '2026-01-31' }],
    ['seven decimals', { mid: '16800.1234567' }], ['zero', { buy: '0' }], ['a sign', { buy: '-1' }], ['text', { sell: 'high' }],
    ['a buy above mid', { buy: '16801' }], ['a mid above sell', { mid: '16901' }],
  ])('refuses %s', (_name, change) => {
    expect(outcome(run(createEngine(), 'FINANCE01', 'FX_RATE_SET', { ...rate, ...change }))).toBe('VALIDATION_FAILED')
  })

  it.each([
    ['fx.rate.maxAgeDays', '30', 'PENDING_APPROVAL'], ['fx.rate.maxAgeDays', '31', 'VALIDATION_FAILED'], ['fx.rate.maxAgeDays', '0', 'PENDING_APPROVAL'],
    ['retry.maxAttempts', '0', 'VALIDATION_FAILED'], ['retry.maxAttempts', '10', 'PENDING_APPROVAL'], ['risk.velocity.count', '10000', 'VALIDATION_FAILED'],
  ])('%s = %s gives %s', (key, value, expected) => {
    expect(outcome(run(createEngine(), 'ADMIN01', 'PARAMETER_UPDATE', { key, value, reason }))).toBe(expected)
  })
})

describe('period end', () => {
  it('reconciles before every GL snapshot and keeps one snapshot per batch kind', () => {
    expect(batchStepNames('EOM')).toEqual(['PRECHECK', 'INTEREST_CAPITALISATION', 'MONTHLY_FEE', 'RECONCILE', 'GL_SNAPSHOT'])
    expect(batchStepNames('EOY')).toEqual(['PRECHECK', 'PL_CLOSE', 'RECONCILE', 'GL_SNAPSHOT'])
    const engine = createEngine()
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000' })
    batch(engine, 'EOD', '2026-01-30')
    batch(engine, 'EOM', '2026-01-30')
    expect(Object.keys(engine.state.glSnapshots)).toEqual(['2026-01-30/EOD', '2026-01-30/EOM'])
  })

  it('checks the failing step before the key and the calendar', () => {
    const engine = createEngine()
    expect(batch(engine, 'EOM', '2026-01-29', 'PL_CLOSE').error).toMatchObject({ symbol: 'VALIDATION_FAILED', field: 'failAtStep' })
  })
})

describe('snapshot size', () => {
  it('warns before the storage of a browser is full', () => {
    const snapshot = createEngine().snapshot()
    expect(snapshotUsage(snapshot)).toEqual({ characters: snapshot.length, limit: SNAPSHOT_LIMIT, nearlyFull: false })
    expect(snapshotUsage('x'.repeat(2_000_000)).nearlyFull).toBe(true)
    expect(snapshotUsage('x'.repeat(1_999_999)).nearlyFull).toBe(false)
  })
})
