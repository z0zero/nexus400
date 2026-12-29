// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SimulationEngine } from '@/engine'
import { glLedger, journalDetail, statement } from '@/engine/queries'
import { approve, batch, createEngine, newKey, outcome, run } from './helpers'

const DINA = '001400000001'
const RAKA = '001400000002'
const external = { rail: 'BIFAST' as const, fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '7700001', beneficiaryName: 'Synthetic Person', amount: '100000' }
const silent = { ...external, toAccountNo: '7700888' }
const lastAudit = (engine: SimulationEngine) => engine.state.audit.at(-1)
const eventsOf = (engine: SimulationEngine, reference: string) => journalDetail(engine.state, reference)?.events ?? []
const resolveOrder = (engine: SimulationEngine, orderId: string, result: 'SETTLED' | 'REJECTED') => approve(engine, 'BACKOFC02', run(engine, 'BACKOFC01', 'ORDER_RESOLVE', { orderId, outcome: result }))

describe('the envelope', () => {
  it.each([['no', undefined], ['a short', 'short'], ['a badly formed', 'has a blank in it']])('names no request key when the request has %s one', (_, requestKey) => {
    const engine = createEngine()
    const request = { operation: 'TRANSFER_INTERNAL', userId: 'TELLER01', channel: 'TELLER', payload: { fromAccountNo: DINA, toAccountNo: RAKA, amount: '1000' }, requestKey }
    const result = engine.execute(request as Parameters<SimulationEngine['execute']>[0])
    expect(result).toMatchObject({ status: 'REJECTED', requestKey: null, error: { symbol: 'IDEMPOTENCY_KEY_REQUIRED', field: 'requestKey' } })
    expect(lastAudit(engine)).toMatchObject({ outcome: 'REJECTED', requestKey: null })
  })

  it('gives null instead of an empty result, and only the state of the approval for a decision that posts nothing', () => {
    const engine = createEngine()
    expect(run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '1000' }).result).toBeNull()
    const pending = run(engine, 'BACKOFC01', 'REVERSAL', { reference: 'NX40019', reason: 'Wrong receiver' })
    expect(pending).toMatchObject({ status: 'PENDING_APPROVAL', result: null })
    expect(run(engine, 'BACKOFC02', 'REJECT', { approvalId: pending.approvalId ?? '', reason: 'Not needed' }).result).toEqual({ approvalStatus: 'REJECTED' })
  })

  it.each([['extra', 'extra'], ['a'.repeat(41), null], ['no such-field', null], ['<b>', null]])('names the unknown field %j only when it reads like a field', (field, named) => {
    const result = run(createEngine(), 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '1000', [field]: 'x' } as never)
    expect(result.error).toMatchObject({ symbol: 'VALIDATION_FAILED', field: named })
  })

  it('names the teller of a till only when the request does', () => {
    const engine = createEngine()
    const close = (userId: string, tellerId?: string) => run(engine, userId, 'TILL_CLOSE', { countedAmount: '0', ...(tellerId && { tellerId }) }).error
    expect(close('TELLER02')).toMatchObject({ symbol: 'TILL_NOT_OPEN', field: null })
    expect(close('HEADTLR01', 'TELLER02')).toMatchObject({ symbol: 'TILL_NOT_OPEN', field: 'tellerId' })
  })

  it('carries the date of the command for a batch, and the date of the bank when it is refused or repeated', () => {
    const engine = createEngine()
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
    batch(engine, 'EOD', '2026-01-30')
    batch(engine, 'EOM', '2026-01-30')
    const key = newKey()
    const start = () => run(engine, 'OPER01', 'BATCH_RUN', { kind: 'SOD', businessDate: '2026-02-02' }, { key })
    expect([start().businessDate, lastAudit(engine)?.businessDate]).toEqual(['2026-02-02', '2026-02-02'])
    expect(start()).toMatchObject({ replayed: true, businessDate: '2026-02-02' })
    expect(lastAudit(engine)).toMatchObject({ replayed: true, businessDate: '2026-02-02' })
    expect([batch(engine, 'SOD', '2026-02-04').businessDate, lastAudit(engine)?.businessDate]).toEqual(['2026-02-02', '2026-02-02'])
  })
})

describe('what a command leaves behind', () => {
  it('invents no address for a customer', () => {
    const engine = createEngine()
    const { result } = run(engine, 'CSR01', 'CIF_CREATE', { name: 'Synthetic Person', type: 'INDIVIDUAL', branch: '001', riskRating: 'LOW' })
    expect(engine.state.customers[String(result?.cifNo)]).toMatchObject({ email: null, phone: null })
  })

  it('names the journal of a cash difference as its source', () => {
    const engine = createEngine()
    const closed = run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '99999000.00' })
    const settled = closed.status === 'PENDING_APPROVAL' ? approve(engine, 'HEADTLR01', closed) : closed
    expect(Object.values(engine.state.exceptions)).toMatchObject([{ type: 'CASH_DIFFERENCE', sourceRef: settled.reference }])
  })

  it('closes the exception of an order without a note and keeps the words of the adapter', () => {
    const engine = createEngine()
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', silent)
    const { adapterMessage } = engine.state.orders.PO1!
    expect(adapterMessage).toMatch(/timeout/)
    resolveOrder(engine, 'PO1', 'SETTLED')
    expect(engine.state.orders.PO1).toMatchObject({ status: 'SETTLED', adapterMessage })
    expect(engine.state.exceptions.EX1).toMatchObject({ status: 'RESOLVED', resolvedBy: 'BACKOFC01', resolutionNote: null })
  })

  it('says nothing for an adapter that was never called', () => {
    const engine = createEngine()
    engine.setFault('AFTER_OUTGOING_COMMIT')
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', external)
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
    const { result } = batch(engine, 'EOD', '2026-01-30')
    expect(engine.state.orders.PO1).toMatchObject({ status: 'IN_DOUBT', adapterMessage: null })
    // The business day and the order it turned into a doubt.
    expect(result?.steps).toContainEqual({ step: 'PRECHECK', status: 'COMPLETED', itemCount: 2, journalCount: 0 })
  })

  it('gives an expired request no reason, because nobody gave one', () => {
    const engine = createEngine()
    const { approvalId } = run(engine, 'BACKOFC01', 'REVERSAL', { reference: 'NX40018', reason: 'Wrong receiver' })
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
    batch(engine, 'EOD', '2026-01-30')
    batch(engine, 'EOM', '2026-01-30')
    expect(engine.state.approvals[approvalId ?? '']).toMatchObject({ status: 'EXPIRED', decisionReason: null })
  })

  it('repeats the name of the receiver on every journal of an order, and words nothing itself', () => {
    const engine = createEngine()
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', external)
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', { ...external, toAccountNo: '7700999' })
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
    batch(engine, 'EOD', '2026-01-30')
    const texts = engine.state.journals.filter(({ requestKey }) => requestKey !== null).map(({ txnCode, narrative }) => [txnCode, narrative])
    expect(texts.slice(0, 5)).toEqual([['EXO', 'Synthetic Person'], ['EXS', 'Synthetic Person'], ['EXO', 'Synthetic Person'], ['REV', 'Synthetic Person'], ['TIC', null]])
    expect(engine.state.journals.filter(({ maker }) => maker === 'BATCH').map(({ narrative }) => narrative).filter(Boolean)).toEqual(['Term deposit accrual to 2026-01-30'])
  })
})

describe('the timeline of a journal', () => {
  it('follows the order in which things happen, never at an earlier time', () => {
    const engine = createEngine()
    const pending = run(engine, 'TELLER31', 'EXTERNAL_TRANSFER', { ...silent, fromAccountNo: '003410000001', amount: '150000000' })
    const { reference } = approve(engine, 'HEADTLR31', pending)
    resolveOrder(engine, 'PO1', 'REJECTED')
    const events = eventsOf(engine, reference ?? '')
    expect(events.map(({ type, user }) => [type, user])).toEqual([
      ['REQUESTED', 'TELLER31'], ['APPROVED', 'HEADTLR31'], ['POSTED', 'TELLER31'], ['RISK_FLAGGED', null], ['ORDER_SENT', null], ['ORDER_IN_DOUBT', null], ['REVERSED', 'BACKOFC01'], ['ORDER_REJECTED', 'BACKOFC02'],
    ])
    const times = events.map(({ at }) => at)
    expect(times).toEqual([...times].sort())
    // The doubt began when the exception was opened, not when the order was sent.
    expect(events.find(({ type }) => type === 'ORDER_IN_DOUBT')?.at).toBe(engine.state.exceptions.EX1?.openedAt)
  })

  it('names nobody for an answer of the rail', () => {
    const engine = createEngine()
    const { reference } = run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', external)
    expect(eventsOf(engine, reference ?? '').map(({ type, user }) => [type, user])).toEqual([['POSTED', 'TELLER01'], ['ORDER_SENT', null], ['ORDER_SETTLED', null]])
  })
})

describe('balances of a period', () => {
  /** The seed keeps its journals of 30 January, although this bank opens two days before them. */
  function movedBack(): SimulationEngine {
    const engine = createEngine({ businessDate: '2026-01-28' })
    expect(outcome(approve(engine, 'HEADTLR01', run(engine, 'TELLER01', 'TD_BREAK', { accountNo: '001500000001', reason: 'Customer request' })))).toBe('POSTED')
    return engine
  }

  it('opens a statement with all lines of earlier dates and adds up to its closing', () => {
    const book = statement(movedBack().state, DINA, { from: '2026-01-30', to: '2026-01-30' })
    expect(book).toMatchObject({ opening: '23150000.00', closing: '22500000.00' })
    expect(book?.lines.at(-1)?.balance_after).toBe('22500000.00')
  })

  it('opens the ledger of a GL account the same way', () => {
    const { state } = movedBack()
    const filter = { currency: 'IDR', branch: '001' }
    const before = glLedger(state, '2010', { ...filter, to: '2026-01-29' })
    const after = glLedger(state, '2010', { ...filter, from: '2026-01-30', to: '2026-01-30' })
    expect(after?.opening).toBe(before?.closing)
    expect(after?.items.at(-1)?.balance).toBe(after?.closing)
    expect(after?.closing).toBe(glLedger(state, '2010', { ...filter, to: '2026-01-30' })?.closing)
  })
})

describe('an end of day that failed before its first step was kept', () => {
  it('looks at the tills again when it is resumed', () => {
    const engine = createEngine()
    expect(outcome(batch(engine, 'EOD', '2026-01-30', 'PRECHECK'))).toBe('BATCH_STEP_FAILED')
    expect(outcome(batch(engine, 'EOD', '2026-01-30'))).toBe('TILLS_STILL_OPEN')
    expect(engine.state.day.state).toBe('OPEN')
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
    expect(outcome(batch(engine, 'EOD', '2026-01-30'))).toBe('COMPLETED')
  })
})
