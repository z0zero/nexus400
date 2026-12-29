// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { SimulationEngine } from '@/engine'
import { assertBusinessBalance, onAccount, onGl, withInterBranchLines } from '@/engine/journal'
import { reconciliationChecks, requestResult } from '@/engine/queries'
import { approve, balance, businessState, createEngine, newKey, outcome, run } from './helpers'

const RAKA = '001400000002'
const DINA = '001400000001'
const BIMA_002 = '002400000001'
const BAHARI_003 = '003410000001'
const transfer = { fromAccountNo: DINA, toAccountNo: RAKA, amount: '250000.00' }
const external = { rail: 'BIFAST' as const, fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '7700001', beneficiaryName: 'Synthetic Person', amount: '100000.00' }

describe('posting', () => {
  it('moves money between two accounts with a balanced pair of lines', () => {
    const engine = createEngine()
    const result = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer)
    expect(result).toMatchObject({ status: 'POSTED', reference: 'NX40019', executionMode: 'SIMULATION', replayed: false, error: null, businessDate: '2026-01-30' })
    expect([balance(engine, DINA), balance(engine, RAKA)]).toEqual(['12250000.00', '8050000.00'])
    expect(engine.state.journals.at(-1)?.lines).toEqual([
      { branch: '001', gl: '2010', accountNo: DINA, currency: 'IDR', drCr: 'D', amount: '250000.00', balanceAfter: '12250000.00' },
      { branch: '001', gl: '2010', accountNo: RAKA, currency: 'IDR', drCr: 'C', amount: '250000.00', balanceAfter: '8050000.00' },
    ])
  })

  it('refuses a one-sided journal before inter-branch lines could hide it', () => {
    const { accounts } = createEngine().state
    const source = accounts[DINA]
    if (!source) throw new Error('seed account missing')
    const oneSided = [onAccount(source, 'D', 100n), onGl('001', '4010', 'IDR', 'C', 60n)]
    expect(() => assertBusinessBalance(oneSided)).toThrow('')
    expect(withInterBranchLines(oneSided)).toHaveLength(3)
  })

  it('freezes posted journals', () => {
    const engine = createEngine()
    run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer)
    const line = engine.state.journals.at(-1)?.lines[0] as { amount: string }
    expect(() => { line.amount = '1.00' }).toThrow(TypeError)
  })
})

describe('checks in pipeline order', () => {
  const engine = createEngine()
  const attempt = (userId: string, payload: Record<string, unknown>, options: { channel?: string; key?: string | null } = {}): string =>
    outcome(engine.execute({ operation: 'TRANSFER_INTERNAL', userId, payload, channel: options.channel ?? 'TELLER', requestKey: options.key === undefined ? newKey() : options.key }))

  it.each([
    ['an unknown user', 'NOBODY', {}, {}, 'UNAUTHENTICATED'],
    ['a prototype name as user', 'constructor', {}, {}, 'UNAUTHENTICATED'],
    ['a role without permission, before the missing key', 'AUDITOR01', {}, { key: null }, 'FORBIDDEN'],
    ['a missing key, before the payload', 'TELLER01', {}, { key: null }, 'IDEMPOTENCY_KEY_REQUIRED'],
    ['a short key', 'TELLER01', transfer, { key: 'short' }, 'IDEMPOTENCY_KEY_REQUIRED'],
    ['a staff user on a customer channel', 'TELLER01', transfer, { channel: 'MOBILE' }, 'VALIDATION_FAILED'],
    ['a missing field', 'TELLER01', { ...transfer, toAccountNo: undefined }, {}, 'VALIDATION_FAILED'],
    ['a blank amount', 'TELLER01', { ...transfer, amount: ' ' }, {}, 'VALIDATION_FAILED'],
    ['an unknown field', 'TELLER01', { ...transfer, fee: '1.00' }, {}, 'VALIDATION_FAILED'],
    ['a text that is too long', 'TELLER01', { ...transfer, narrative: 'x'.repeat(141) }, {}, 'VALIDATION_FAILED'],
    ['a JSON number as amount', 'TELLER01', { ...transfer, amount: 5 }, {}, 'AMOUNT_INVALID'],
    ['a negative amount', 'TELLER01', { ...transfer, amount: '-5' }, {}, 'AMOUNT_INVALID'],
    ['zero', 'TELLER01', { ...transfer, amount: '0.00' }, {}, 'AMOUNT_INVALID'],
    ['an amount above the maximum', 'TELLER01', { ...transfer, amount: '1000000000000.00' }, {}, 'AMOUNT_INVALID'],
    ['cents of a rupiah', 'TELLER01', { ...transfer, amount: '10.50' }, {}, 'AMOUNT_SCALE'],
    ['the same account', 'TELLER01', { ...transfer, toAccountNo: DINA }, {}, 'SAME_ACCOUNT'],
    ['more than the available balance', 'TELLER01', { ...transfer, amount: '12500001.00' }, {}, 'INSUFFICIENT_FUNDS'],
  ] as const)('refuses %s', (_name, userId, payload, options, symbol) => {
    const before = businessState(engine.state)
    expect(attempt(userId, payload, options)).toBe(symbol)
    expect(businessState(engine.state)).toEqual(before)
  })

  it('ignores null and blank optional values', () => {
    expect(attempt('TELLER01', { ...transfer, narrative: '  ', fee: null, note: ' \t\r\n' })).toBe('POSTED')
  })

  it('removes the four whitespace characters around identifiers and text before check and fingerprint', () => {
    const engine = createEngine()
    const key = newKey()
    const first = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, narrative: 'Rent  May' }, { key })
    const padded = { fromAccountNo: ` \t${DINA}\r\n`, toAccountNo: `\n${RAKA} `, amount: '250000', narrative: '\t Rent  May\r\n' }
    expect(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', padded, { key })).toEqual({ ...first, replayed: true })
    expect(engine.state.journals.at(-1)?.narrative).toBe('Rent  May')
    // The space inside counts, and so do 140 characters without the padding.
    expect(outcome(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...padded, narrative: 'Rent May' }, { key }))).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(attempt('TELLER01', { ...transfer, narrative: ` ${'a'.repeat(140)} ` })).toBe('POSTED')
    expect(attempt('TELLER01', { ...transfer, narrative: ` ${'a'.repeat(141)}` })).toBe('VALIDATION_FAILED')
  })

  it.each([
    ['a tab inside', { narrative: 'Rent\tMay' }, 'VALIDATION_FAILED'],
    ['a line feed inside', { narrative: 'Rent\nMay' }, 'VALIDATION_FAILED'],
    ['a null character at the end', { narrative: 'Rent\u0000' }, 'VALIDATION_FAILED'],
    ['a vertical tab at the start', { narrative: '\u000bRent' }, 'VALIDATION_FAILED'],
    ['only a form feed', { narrative: '\f' }, 'VALIDATION_FAILED'],
    ['the last control character below space', { narrative: 'a\u001fb' }, 'VALIDATION_FAILED'],
    ['a delete character', { narrative: 'a\u007fb' }, 'VALIDATION_FAILED'],
    ['a control character in an identifier', { toAccountNo: `${RAKA.slice(0, 6)}\t${RAKA.slice(6)}` }, 'VALIDATION_FAILED'],
    ['a no-break space, which is content', { narrative: '\u00a0' }, 'POSTED'],
    ['the first C1 control character', { narrative: 'a\u0080b' }, 'VALIDATION_FAILED'],
    ['the last C1 control character', { narrative: 'a\u009fb' }, 'VALIDATION_FAILED'],
    ['a character above the control ranges', { narrative: 'a\u00a1b' }, 'POSTED'],
    ['an account number with a no-break space', { toAccountNo: `${RAKA}\u00a0` }, 'ACCOUNT_NOT_FOUND'],
    ['a space before the amount', { amount: ' 250000' }, 'AMOUNT_INVALID'],
    ['a line feed after the amount', { amount: '250000\n' }, 'AMOUNT_INVALID'],
    ['a blank amount of tabs', { amount: '\t\t' }, 'VALIDATION_FAILED'],
  ])('handles %s', (_, change, expected) => {
    expect(attempt('TELLER01', { ...transfer, ...change })).toBe(expected)
  })

  it('takes dates and enumerations exactly as sent', () => {
    const engine = createEngine()
    for (const payload of [{ kind: 'EOD ', businessDate: '2026-01-30' }, { kind: 'EOD', businessDate: ' 2026-01-30' }]) {
      expect(outcome(engine.execute({ operation: 'BATCH_RUN', userId: 'OPER01', channel: 'TELLER', requestKey: newKey(), payload }))).toBe('VALIDATION_FAILED')
    }
  })
})

describe('audit', () => {
  const digestOf = (payload: Record<string, unknown>) => {
    const engine = createEngine()
    const answer = engine.execute({ operation: 'TRANSFER_INTERNAL', userId: 'TELLER01', payload, channel: 'TELLER', requestKey: newKey() })
    expect(outcome(answer)).toBe('VALIDATION_FAILED')
    return { digest: engine.state.audit.at(-1)?.payloadDigest, field: answer.error?.field }
  }

  it('sorts the keys of a payload by code point before it takes the digest', () => {
    expect(digestOf({ '\u{1f33e}': 1, '\ufffd': 2, a: 3, _: 4, Z: 5, aa: 6 }).digest).toBe(createHash('sha256').update('{"Z":5,"_":4,"a":3,"aa":6,"\ufffd":2,"\u{1f33e}":1}').digest('hex'))
  })

  it.each([[{ narrative: 'x\ud83c' }], [{ narrative: '\udf3e\ud83c' }], [{ 'x\udf3e': null }], [{ unknown: 1, lines: [{ gl: '\ud83c' }] }]])('refuses half of a surrogate pair before any field, and records no digest', (payload) => {
    expect(digestOf(payload)).toEqual({ digest: null, field: null })
  })

  it('records an unknown channel as NONE', () => {
    const engine = createEngine()
    for (const channel of ['MOBILE', 'FAX', '']) run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '002400000001', amount: '750000' }, { channel })
    expect(engine.state.audit.slice(-3).map((record) => [record.channel, record.outcome])).toEqual([['MOBILE', 'REJECTED'], ['NONE', 'REJECTED'], ['NONE', 'REJECTED']])
  })
})

describe('idempotency', () => {
  it('returns the stored result once and refuses other content', () => {
    const engine = createEngine()
    const key = newKey()
    const first = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer, { key })
    const again = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, amount: '250000', narrative: '' }, { key })
    expect(again).toEqual({ ...first, replayed: true })
    expect(outcome(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, amount: '250001' }, { key }))).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(outcome(run(engine, 'TELLER02', 'TRANSFER_INTERNAL', transfer, { key }))).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(balance(engine, DINA)).toBe('12250000.00')
    expect(requestResult(engine.state, key, 'TELLER01')).toEqual({ ...first, replayed: true })
    expect(requestResult(engine.state, key, 'TELLER02')).toBeNull()
    expect(requestResult(engine.state, 'constructor', 'TELLER01')).toBeNull()
  })

  it('ignores leading and trailing zeros of amounts, but compares a parameter value as text', () => {
    const engine = createEngine()
    const key = newKey()
    const first = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer, { key })
    for (const amount of ['250000', '000250000.0', `${'0'.repeat(60)}250000.${'0'.repeat(60)}`]) expect(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, amount }, { key })).toEqual({ ...first, replayed: true })
    expect(outcome(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, amount: '250000.001' }, { key }))).toBe('IDEMPOTENCY_KEY_REUSED')
    const parameter = { key: 'fx.rate.maxAgeDays', reason: 'Review' }
    const other = newKey()
    expect(outcome(run(engine, 'ADMIN01', 'PARAMETER_UPDATE', { ...parameter, value: '5' }, { key: other }))).toBe('PENDING_APPROVAL')
    expect(outcome(run(engine, 'ADMIN01', 'PARAMETER_UPDATE', { ...parameter, value: '05' }, { key: other }))).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('lets a rejected request use its key again', () => {
    const engine = createEngine()
    const key = newKey()
    expect(outcome(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, amount: '99000000' }, { key }))).toBe('INSUFFICIENT_FUNDS')
    expect(outcome(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer, { key }))).toBe('POSTED')
  })
})

describe('sandbox faults', () => {
  it.each(['AFTER_DEBIT', 'BEFORE_COMMIT'] as const)('%s rolls everything back and fires once', (point) => {
    const engine = createEngine()
    const before = businessState(engine.state)
    const key = newKey()
    engine.setFault(point)
    const failed = run(engine, 'TELLER01', 'CASH_DEPOSIT', { accountNo: DINA, amount: '500000000' }, { key })
    // A teller needs approval for this amount, so nothing is debited yet and only BEFORE_COMMIT fires.
    if (point === 'AFTER_DEBIT') expect(failed.status).toBe('PENDING_APPROVAL')
    else {
      expect(failed).toMatchObject({ status: 'FAILED', error: { symbol: 'FAULT_INJECTED' } })
      expect(businessState(engine.state)).toEqual(before)
    }
  })

  it('undoes a debit, the till and the risk flags', () => {
    const engine = createEngine()
    const before = businessState(engine.state)
    const key = newKey()
    engine.setFault('AFTER_DEBIT')
    expect(outcome(run(engine, 'TELLER01', 'CASH_WITHDRAWAL', { accountNo: DINA, amount: '500000' }, { key }))).toBe('FAULT_INJECTED')
    expect(businessState(engine.state)).toEqual(before)
    expect(engine.fault).toBeNull()
    expect(outcome(run(engine, 'TELLER01', 'CASH_WITHDRAWAL', { accountNo: DINA, amount: '500000' }, { key }))).toBe('POSTED')
  })

  it('leaves the order SENT when the adapter is never called, also after a restart', () => {
    const engine = createEngine()
    engine.setFault('AFTER_OUTGOING_COMMIT')
    const result = run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', external)
    expect(result).toMatchObject({ status: 'POSTED', result: { orderId: 'PO1', orderStatus: 'SENT' } })
    expect(engine.state.orders.PO1).toMatchObject({ status: 'SENT', maker: 'TELLER01' })
    expect(reconciliationChecks(engine.state).every((check) => check.result === 'PASS')).toBe(true)

    const restarted = createEngine()
    restarted.restore(engine.snapshot())
    expect(restarted.state).toEqual(engine.state)
    expect(outcome(approve(restarted, 'BACKOFC02', run(restarted, 'BACKOFC01', 'ORDER_RESOLVE', { orderId: 'PO1', outcome: 'REJECTED' })))).toBe('POSTED')
    expect(balance(restarted, DINA)).toBe('12500000.00')

    expect(outcome(approve(engine, 'BACKOFC02', run(engine, 'BACKOFC01', 'ORDER_RESOLVE', { orderId: 'PO1', outcome: 'SETTLED' })))).toBe('POSTED')
    expect(outcome(run(engine, 'BACKOFC01', 'ORDER_RESOLVE', { orderId: 'PO1', outcome: 'SETTLED' }))).toBe('ORDER_NOT_IN_DOUBT')
  })
})

describe('maker-checker', () => {
  it('holds a large transfer until another authorised person decides', () => {
    const engine = createEngine()
    const pending = run(engine, 'HEADTLR31', 'TRANSFER_INTERNAL', { fromAccountNo: BAHARI_003, toAccountNo: '003400000001', amount: '300000000' })
    expect(pending).toMatchObject({ status: 'PENDING_APPROVAL', reference: null })
    expect(balance(engine, BAHARI_003)).toBe('850000000.00')
    expect(outcome(approve(engine, 'HEADTLR31', pending))).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(outcome(approve(engine, 'BRMGR01', pending))).toBe('BRANCH_SCOPE')
    expect(outcome(approve(engine, 'BRMGR31', pending))).toBe('POSTED')
    expect(outcome(approve(engine, 'BRMGR31', pending))).toBe('APPROVAL_NOT_PENDING')
    expect(engine.state.journals.at(-1)).toMatchObject({ maker: 'HEADTLR31', checker: 'BRMGR31', originBranch: '003' })
  })

  it('keeps maker, checker, channel and key of the request on the answer of the rail', () => {
    const engine = createEngine()
    const pending = run(engine, 'TELLER31', 'EXTERNAL_TRANSFER', { ...external, fromAccountNo: BAHARI_003, amount: '60000000' }, { channel: '5250', key: 'rail-request-1' })
    const approved = run(engine, 'HEADTLR31', 'APPROVE', { approvalId: pending.approvalId ?? '' }, { key: 'rail-approve-1' })
    expect(approved).toMatchObject({ status: 'POSTED', result: { orderId: 'PO1', orderStatus: 'SETTLED' } })
    const [sent, settled] = engine.state.journals.slice(-2)
    expect([sent?.txnCode, settled?.txnCode]).toEqual(['EXO', 'EXS'])
    for (const journal of [sent, settled]) expect(journal).toMatchObject({ maker: 'TELLER31', checker: 'HEADTLR31', channel: '5250', requestKey: 'rail-request-1', originBranch: '003' })
    // The approval posted the outgoing journal, so its stored result carries the answer.
    expect(requestResult(engine.state, 'rail-approve-1', 'HEADTLR31')?.result?.orderStatus).toBe('SETTLED')
    expect(requestResult(engine.state, 'rail-request-1', 'TELLER31')).toMatchObject({ status: 'PENDING_APPROVAL', result: null })
  })

  it('keeps the request pending when the checks fail at approval', () => {
    const engine = createEngine()
    const pending = run(engine, 'TELLER31', 'TRANSFER_INTERNAL', { fromAccountNo: BAHARI_003, toAccountNo: '003400000001', amount: '240000000' })
    const hold = run(engine, 'BRMGR31', 'HOLD_PLACE', { accountNo: BAHARI_003, amount: '700000000', reason: 'test' })
    expect(outcome(hold)).toBe('FORBIDDEN')
    for (let count = 0; count < 3; count += 1) {
      const big = run(engine, 'TELLER31', 'TRANSFER_INTERNAL', { fromAccountNo: BAHARI_003, toAccountNo: '003400000001', amount: '249000000' })
      expect(outcome(approve(engine, 'HEADTLR31', big))).toBe('POSTED')
    }
    expect(outcome(approve(engine, 'HEADTLR31', pending))).toBe('INSUFFICIENT_FUNDS')
    expect(engine.state.approvals[pending.approvalId ?? '']?.status).toBe('PENDING')
  })

  it('reverses once, at the head office when a bank-wide user asks', () => {
    const engine = createEngine()
    const original = run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { ...transfer, toAccountNo: BIMA_002 })
    const pending = run(engine, 'BACKOFC01', 'REVERSAL', { reference: original.reference ?? '', reason: 'wrong beneficiary' })
    expect(outcome(approve(engine, 'BACKOFC02', pending))).toBe('POSTED')
    expect(engine.state.journals.at(-1)).toMatchObject({ txnCode: 'REV', originBranch: '000', reversalOf: original.reference })
    expect([balance(engine, DINA), balance(engine, BIMA_002)]).toEqual(['12500000.00', '15000000.00'])
    expect(outcome(run(engine, 'BACKOFC01', 'REVERSAL', { reference: original.reference ?? '', reason: 'again' }))).toBe('ALREADY_REVERSED')
  })
})

describe('snapshots', () => {
  it('continues from a snapshot exactly like the original engine', () => {
    const engine = createEngine()
    run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer)
    const copy = createEngine()
    copy.restore(engine.snapshot())
    expect(copy.state).toEqual(engine.state)
    for (const each of [engine, copy]) run(each, 'TELLER01', 'CASH_DEPOSIT', { accountNo: DINA, amount: '1000' }, { key: 'same-key-0001' })
    expect(copy.state.accounts).toEqual(engine.state.accounts)
    copy.reset()
    expect(copy.state).toEqual(createEngine().state)
  })

  it('refuses foreign text and reports changes to subscribers', () => {
    const engine = SimulationEngine.fromCoreSeed()
    const seen: string[] = []
    const stop = engine.subscribe((event) => seen.push(`${event.type}:${event.version}`))
    expect(() => engine.restore('{"format":"other"}')).toThrow(TypeError)
    // The format before had descriptions and results that the contract does not know.
    expect(() => engine.restore(engine.snapshot().replace('nexus400-simulation-5', 'nexus400-simulation-4'))).toThrow(TypeError)
    run(engine, 'TELLER01', 'TRANSFER_INTERNAL', transfer)
    engine.setFault('BEFORE_COMMIT')
    engine.reset()
    stop()
    engine.reset()
    expect(seen).toEqual(['command:1', 'fault:2', 'reset:3'])
    expect(engine.fault).toBeNull()
  })
})
