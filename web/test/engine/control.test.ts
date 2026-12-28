// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { runScenario, SimulationEngine, SNAPSHOT_LIMIT, snapshotUsage } from '@/engine'
import { batchStepNames, reconciliationChecks, tills } from '@/engine/queries'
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

  // A teller closes with a difference of up to 100,000 alone.
  it.each([['99900000', 'POSTED'], ['99899999', 'PENDING_APPROVAL'], ['100100000', 'POSTED'], ['100100001', 'PENDING_APPROVAL']])('closing 100,000,000 with %s counted gives %s', (countedAmount, expected) => {
    expect(outcome(run(createEngine(), 'TELLER01', 'TILL_CLOSE', { countedAmount }))).toBe(expected)
  })

  it('adds up the differences of one day, shortage and overage alike', () => {
    const engine = createEngine()
    const close = (countedAmount: string) => run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount })
    const reopen = () => expect(outcome(run(engine, 'TELLER01', 'TILL_OPEN', { amount: '1000000' }))).toBe('POSTED')
    expect(outcome(close('99940000'))).toBe('POSTED')
    reopen()
    // 60,000 short and 40,000 over make 100,000.
    expect(outcome(close('1040000'))).toBe('POSTED')
    reopen()
    const pending = close('999999')
    expect(pending.status).toBe('PENDING_APPROVAL')
    expect(engine.state.approvals[pending.approvalId ?? '']).toMatchObject({ amount: '1.00', policyReason: 'TILL_DIFFERENCE' })
    expect(outcome(approve(engine, 'HEADTLR01', pending))).toBe('POSTED')
    reopen()
    // Above the limit for the day, but this count is exact.
    expect(outcome(close('1000000'))).toBe('POSTED')
  })

  it('keeps the owner of a till out of the decision on its closing', () => {
    const engine = createEngine()
    expect(outcome(run(engine, 'HEADTLR01', 'TILL_OPEN', { amount: '10000000' }))).toBe('POSTED')
    const pending = run(engine, 'HEADTLR02', 'TILL_CLOSE', { countedAmount: '9000000', tellerId: 'HEADTLR01' })
    expect(pending.status).toBe('PENDING_APPROVAL')
    expect(outcome(approve(engine, 'HEADTLR01', pending))).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(outcome(run(engine, 'HEADTLR01', 'REJECT', { approvalId: pending.approvalId ?? '', reason }))).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('POSTED')
    // The requester closed the till, not the checker.
    expect(tills(engine.state, { userId: 'HEADTLR01' })).toMatchObject([{ till_status: 'CLOSED', closed_by: 'HEADTLR02', difference_amount: '-1000000.00' }])
  })

  it('lets a head teller of the branch close the till of a colleague', () => {
    const engine = createEngine()
    const close = (userId: string, tellerId: string) => outcome(run(engine, userId, 'TILL_CLOSE', { countedAmount: '100000000', tellerId }))
    expect(close('TELLER02', 'TELLER01')).toBe('FORBIDDEN')
    expect(close('HEADTLR01', 'TELLER02')).toBe('TILL_NOT_OPEN')
    expect(close('HEADTLR21', 'TELLER01')).toBe('BRANCH_SCOPE')
    expect(run(engine, 'HEADTLR01', 'TILL_CLOSE', { countedAmount: '100000000', tellerId: 'TELLER01' }).error).toBeNull()
    expect(Object.values(engine.state.tills)).toMatchObject([{ userId: 'TELLER01', status: 'CLOSED', closedBy: 'HEADTLR01' }])
  })

  it('needs a second person for any difference in the till of a colleague', () => {
    const engine = createEngine()
    const pending = run(engine, 'BRMGR01', 'TILL_CLOSE', { countedAmount: '99999999', tellerId: 'TELLER01' })
    expect(pending.status).toBe('PENDING_APPROVAL')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(outcome(approve(engine, 'HEADTLR01', pending))).toBe('POSTED')
    expect(engine.state.journals.at(-1)).toMatchObject({ txnCode: 'TIC', maker: 'BRMGR01', checker: 'HEADTLR01' })
    expect(Object.values(engine.state.tills)).toMatchObject([{ closedBy: 'BRMGR01', difference: '-1.00' }])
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
  const resolve = (engine: SimulationEngine, userId: string, orderId: string, result: 'SETTLED' | 'REJECTED' = 'SETTLED') => run(engine, userId, 'ORDER_RESOLVE', { orderId, outcome: result })

  it('needs two people for a resolution, none of them the maker of the order', () => {
    const engine = createEngine()
    run(engine, 'BACKOFC01', 'EXTERNAL_TRANSFER', { ...external, toAccountNo: '7700888' })
    run(engine, 'BACKOFC01', 'EXTERNAL_TRANSFER', external)
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', { ...external, toAccountNo: '7700888' })
    expect(['PO9', 'PO1', 'PO2'].map((orderId) => outcome(resolve(engine, 'BACKOFC01', orderId)))).toEqual(['ORDER_NOT_FOUND', 'SELF_APPROVAL_FORBIDDEN', 'SELF_APPROVAL_FORBIDDEN'])
    expect(outcome(resolve(engine, 'BACKOFC02', 'PO2'))).toBe('ORDER_NOT_IN_DOUBT')

    const ownOrder = resolve(engine, 'BACKOFC02', 'PO1')
    expect(ownOrder.status).toBe('PENDING_APPROVAL')
    expect(engine.state.approvals[ownOrder.approvalId ?? '']?.amount).toBeNull()
    expect(outcome(approve(engine, 'BACKOFC01', ownOrder))).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(outcome(run(engine, 'BACKOFC01', 'REJECT', { approvalId: ownOrder.approvalId ?? '', reason }))).toBe('SELF_APPROVAL_FORBIDDEN')
    // With only two people in the back office, finance decides.
    expect(outcome(approve(engine, 'FINANCE01', ownOrder))).toBe('POSTED')

    const pending = resolve(engine, 'BACKOFC01', 'PO3')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('AUTHORITY_INSUFFICIENT')
    expect(approve(engine, 'BACKOFC02', pending)).toMatchObject({ status: 'POSTED', result: { orderId: 'PO3', orderStatus: 'SETTLED' } })
    expect(engine.state.journals.at(-1)).toMatchObject({ txnCode: 'EXS', maker: 'BACKOFC01', checker: 'BACKOFC02' })
  })

  it('withdraws a settlement only when the rail contradicted it', () => {
    const engine = createEngine()
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', external)
    expect(outcome(resolve(engine, 'BACKOFC01', 'PO1', 'REJECTED'))).toBe('ORDER_NOT_IN_DOUBT')
    // This engine never receives a late answer, so the exception comes from a prepared snapshot.
    const snapshot = JSON.parse(engine.snapshot()) as { state: { exceptions: Record<string, unknown>; sequences: { exception: number } } }
    snapshot.state.sequences.exception = 1
    snapshot.state.exceptions.EX1 = {
      exceptionId: 'EX1', type: 'RAIL_MISMATCH', branch: '000', amount: '100000.00', currency: 'IDR', sourceRef: 'PO1', detail: 'late answer', businessDate: '2026-01-30',
      status: 'OPEN', openedAt: '2026-01-30T03:00:00.000Z', resolvedBy: null, resolvedAt: null, resolutionNote: null,
    }
    engine.restore(JSON.stringify(snapshot))
    expect(outcome(resolve(engine, 'BACKOFC01', 'PO1', 'SETTLED'))).toBe('ORDER_NOT_IN_DOUBT')
    const [sent, settled] = engine.state.journals.slice(-2)
    const result = approve(engine, 'BACKOFC02', resolve(engine, 'BACKOFC01', 'PO1', 'REJECTED'))
    expect(engine.state.journals.slice(-2).map((journal) => [journal.txnCode, journal.reversalOf])).toEqual([['REV', settled?.reference], ['REV', sent?.reference]])
    expect(result).toMatchObject({ status: 'POSTED', reference: engine.state.journals.at(-1)?.reference })
    expect(engine.state.orders.PO1).toMatchObject({ status: 'REJECTED', settlementReference: result.reference })
    expect(engine.state.exceptions.EX1).toMatchObject({ status: 'RESOLVED' })
    // The transfer of 100,000 and its fee of 2,500 are back.
    expect(balance(engine, DINA)).toBe('12500000.00')
    expect(reconciliationChecks(engine.state).filter((check) => check.result !== 'PASS')).toEqual([])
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

describe('vault cash in manual journals', () => {
  type Line = { branch: string; gl: string; currency: string; drCr: 'D' | 'C'; amount: string }
  const line = (gl: string, drCr: 'D' | 'C', amount: string, currency = 'IDR'): Line => ({ branch: '001', gl, currency, drCr, amount })
  const journal = (engine: SimulationEngine, lines: Line[]) => run(engine, 'FINANCE01', 'GL_JOURNAL', { narrative: 'Manual entry', lines })

  // The vault of branch 001 holds 1,910,000,000 rupiah and 1,000 dollars.
  it.each([
    ['1910000000', 'IDR', 'PENDING_APPROVAL'], ['1910000001', 'IDR', 'VAULT_INSUFFICIENT_CASH'], ['1000', 'USD', 'PENDING_APPROVAL'], ['1000.01', 'USD', 'VAULT_INSUFFICIENT_CASH'],
  ])('taking %s %s gives %s', (amount, currency, expected) => {
    expect(outcome(journal(createEngine(), [line('5900', 'D', amount, currency), line('1010', 'C', amount, currency)]))).toBe(expected)
  })

  it('takes 2 to 500 lines and trims the text in them', () => {
    const lines = (count: number) => [...Array.from({ length: count - 1 }, () => line('5900', 'D', '1')), line('2990', 'C', String(count - 1))]
    expect([1, 2, 500, 501].map((count) => outcome(journal(createEngine(), count === 1 ? [line('5900', 'D', '1')] : lines(count))))).toEqual(['VALIDATION_FAILED', 'PENDING_APPROVAL', 'PENDING_APPROVAL', 'VALIDATION_FAILED'])
    const engine = createEngine()
    const padded = journal(engine, [{ ...line('5900', 'D', '1'), branch: ' 001\n', gl: '\t5900' }, { ...line('2990', 'C', '1'), currency: 'IDR ' }])
    expect(engine.state.approvals[padded.approvalId ?? '']?.payload.lines).toEqual([line('5900', 'D', '1.00'), line('2990', 'C', '1.00')])
    expect(outcome(journal(engine, [{ ...line('5900', 'D', '1'), gl: '59\t00' }, line('2990', 'C', '1')]))).toBe('VALIDATION_FAILED')
    expect(outcome(journal(engine, [{ ...line('5900', 'D', '1'), drCr: 'D ' as 'D' }, line('2990', 'C', '1')]))).toBe('VALIDATION_FAILED')
  })

  it('looks at the net amount, again at approval, and at the reversal', () => {
    const engine = createEngine()
    expect(outcome(journal(engine, [line('1010', 'C', '2000000000'), line('1010', 'D', '100000000'), line('5900', 'D', '1900000000')]))).toBe('PENDING_APPROVAL')
    const deposit = approve(engine, 'FINANCE02', journal(engine, [line('1010', 'D', '500000'), line('2990', 'C', '500000')]))
    expect(deposit.status).toBe('POSTED')
    const all = journal(engine, [line('5900', 'D', '1910500000'), line('1010', 'C', '1910500000')])
    // 1,910,500,000 less a till of 1,909,999,999 leaves 500,001. After two rupiah more it is 499,999.
    expect(outcome(approve(engine, 'BRMGR01', run(engine, 'HEADTLR01', 'TILL_OPEN', { amount: '1909999999' })))).toBe('POSTED')
    expect(outcome(approve(engine, 'FINANCE02', all))).toBe('VAULT_INSUFFICIENT_CASH')
    const reverse = () => outcome(run(engine, 'FINANCE01', 'REVERSAL', { reference: deposit.reference ?? '', reason }))
    expect(reverse()).toBe('PENDING_APPROVAL')
    expect(outcome(run(engine, 'TELLER02', 'TILL_OPEN', { amount: '2' }))).toBe('POSTED')
    expect(reverse()).toBe('VAULT_INSUFFICIENT_CASH')
  })
})

describe('suspense', () => {
  it('asks for authority over money credited to an account, not over a return', () => {
    const engine = createEngine()
    const receive = () => String(run(engine, 'SVCCHNL', 'INCOMING_CREDIT', { rail: 'RTGS', toAccountNo: '999999999999', amount: '250000001', senderBank: 'BANK-C', senderName: 'Synthetic Sender' }, { channel: 'RAIL' }).result?.suspenseId)
    const credit = run(engine, 'BACKOFC01', 'SUSPENSE_RESOLVE', { suspenseId: receive(), action: 'CREDIT_ACCOUNT', accountNo: DINA })
    expect(engine.state.approvals[credit.approvalId ?? '']).toMatchObject({ amount: '250000001.00', currency: 'IDR' })
    expect(outcome(approve(engine, 'BACKOFC02', credit))).toBe('AUTHORITY_INSUFFICIENT')
    expect(outcome(approve(engine, 'FINANCE01', credit))).toBe('POSTED')
    expect(balance(engine, DINA)).toBe('262500001.00')
    const back = run(engine, 'BACKOFC01', 'SUSPENSE_RESOLVE', { suspenseId: receive(), action: 'RETURN' })
    expect(engine.state.approvals[back.approvalId ?? '']?.amount).toBeNull()
    expect(outcome(approve(engine, 'BACKOFC02', back))).toBe('POSTED')
  })
})

describe('reversal dates', () => {
  it('takes back a bill or a QRIS payment on its own date only', () => {
    const engine = createEngine()
    const references = [
      run(engine, 'TELLER01', 'BILL_PAYMENT', { billerCode: 'PWR01', billReference: 'B1', fromAccountNo: DINA, amount: '1000' }),
      run(engine, 'SVCCHNL', 'QRIS_PAYMENT', { merchantId: Object.keys(engine.state.merchants)[0] ?? '', fromAccountNo: DINA, amount: '1000' }, { channel: 'MOBILE' }),
      run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '001400000002', amount: '1000' }),
    ].map((result) => result.reference ?? '')
    const reverse = () => references.map((reference) => outcome(run(engine, 'BACKOFC01', 'REVERSAL', { reference, reason })))
    expect(reverse()).toEqual(['PENDING_APPROVAL', 'PENDING_APPROVAL', 'PENDING_APPROVAL'])
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000' })
    for (const [kind, date] of [['EOD', '2026-01-30'], ['EOM', '2026-01-30'], ['SOD', '2026-02-02']] as const) expect(outcome(batch(engine, kind, date))).toBe('COMPLETED')
    expect(reverse()).toEqual(['NOT_REVERSIBLE', 'NOT_REVERSIBLE', 'PENDING_APPROVAL'])
  })
})

describe('faults in scenarios', () => {
  it('arms a fault for its own step only', () => {
    const transfer = { actor: 'TELLER01', channel: 'TELLER', operation: 'TRANSFER_INTERNAL', payload: { fromAccountNo: DINA, toAccountNo: '001400000002', amount: '1000' }, expect: {} }
    const steps = [
      { ...transfer, id: 'one', requestKey: 'fault-step-1', fault: 'BEFORE_COMMIT' as const }, { ...transfer, id: 'two', requestKey: 'fault-step-1' },
      // An internal transfer never reaches this point.
      { ...transfer, id: 'three', requestKey: 'fault-step-3', fault: 'AFTER_OUTGOING_COMMIT' as const }, { ...transfer, id: 'four', requestKey: 'fault-step-4', operation: 'EXTERNAL_TRANSFER', payload: external },
    ]
    const engine = createEngine()
    const results = runScenario(engine, { id: 'faults', title: 'faults', tags: [], steps }).map((step) => step.results[0])
    expect(results.map((result) => result?.error?.symbol ?? result?.result?.orderStatus ?? result?.status)).toEqual(['FAULT_INJECTED', 'POSTED', 'POSTED', 'SETTLED'])
    expect(engine.fault).toBeNull()
    const both = { ...transfer, id: 'five', requestKey: 'fault-step-5', fault: 'BEFORE_COMMIT' as const, repeat: 2 }
    expect(() => runScenario(engine, { id: 'faults', title: 'faults', tags: [], steps: [both] })).toThrow(RangeError)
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

describe('money parameters', () => {
  it.each([
    ['999999999999', '999999999999.00'], ['5000.00000000000000000000000', '5000.00'], ['999999999999.99', null], ['1000000000000', null], ['5000.5', null], ['-1', null],
  ])('%s is stored as %s', (value, stored) => {
    const engine = createEngine()
    const pending = run(engine, 'ADMIN01', 'PARAMETER_UPDATE', { key: 'risk.largeCash.idr', value, reason })
    expect(outcome(pending)).toBe(stored === null ? 'VALIDATION_FAILED' : 'PENDING_APPROVAL')
    if (stored !== null) approve(engine, 'ADMIN02', pending)
    expect(engine.state.parameters['risk.largeCash.idr']?.value).toBe(stored ?? '500000000.00')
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
