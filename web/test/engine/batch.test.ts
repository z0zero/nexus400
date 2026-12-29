// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { SimulationEngine } from '@/engine'
import { auditRecords, batchStepNames, reconciliationChecks, verifySeals } from '@/engine/queries'
import type { EngineState } from '@/engine/types'
import { batch, createEngine, outcome, run } from './helpers'

/**
 * What a batch must produce, without attempts and timestamps. The number of sealed records is left
 * out, because the failed command and its restart are audited as well.
 */
function effects(state: EngineState): unknown {
  return {
    day: state.day, accounts: state.accounts, termDeposits: state.termDeposits, loans: state.loans, tills: state.tills, snapshots: state.glSnapshots, approvals: Object.values(state.approvals).map((item) => item.status),
    journals: state.journals.map(({ no, txnCode, businessDate, lines }) => ({ no, txnCode, businessDate, lines })),
    steps: Object.values(state.batchRuns).map((item) => [item.kind, item.businessDate, item.status, item.steps.map((step) => [step.name, step.status, step.name === 'AUDIT_SEAL' ? null : step.itemCount, step.journalCount])]),
  }
}

type Kind = Parameters<typeof batch>[1]
const cycle: readonly (readonly [Kind, string])[] = [['EOD', '2026-01-30'], ['EOM', '2026-01-30'], ['SOD', '2026-02-02'], ['EOD', '2026-02-02'], ['SOD', '2026-02-03']]

function prepared(): SimulationEngine {
  const engine = createEngine()
  run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
  return engine
}

function runCycle(engine: SimulationEngine): SimulationEngine {
  for (const [kind, date] of cycle) expect(outcome(batch(engine, kind, date))).toBe('COMPLETED')
  return engine
}

describe('batch', () => {
  const reference = effects(runCycle(prepared()).state)

  it.each(cycle.flatMap(([kind, date], position) => batchStepNames(kind).map((step) => [kind, date, step, position] as const)))('%s %s restarted after a failure at %s gives the same books', (kind, date, step, position) => {
    const engine = prepared()
    for (const [earlierKind, earlierDate] of cycle.slice(0, position)) batch(engine, earlierKind, earlierDate)
    const failed = batch(engine, kind, date, step)
    expect(failed).toMatchObject({ status: 'FAILED', error: { symbol: 'BATCH_STEP_FAILED', detail: step } })
    const resumed = batch(engine, kind, date)
    expect(resumed.status).toBe('COMPLETED')
    expect(resumed.result?.runId).toBe(failed.result?.runId)
    expect(outcome(batch(engine, kind, date))).toBe('BATCH_ALREADY_COMPLETED')
    for (const [laterKind, laterDate] of cycle.slice(position + 1)) batch(engine, laterKind, laterDate)
    expect(effects(engine.state)).toEqual(reference)
  })

  it('keeps the calendar order', () => {
    const engine = createEngine()
    expect(outcome(batch(engine, 'EOD', '2026-01-30'))).toBe('TILLS_STILL_OPEN')
    expect(engine.state.day.state).toBe('OPEN')
    expect(outcome(batch(engine, 'EOD', '2026-01-29'))).toBe('NOT_BUSINESS_DAY')
    expect(outcome(batch(engine, 'EOM', '2026-01-30'))).toBe('BATCH_SEQUENCE')
    expect(outcome(batch(engine, 'SOD', '2026-02-02'))).toBe('BATCH_SEQUENCE')
    expect(outcome(batch(engine, 'EOD', '2026-01-30', 'PL_CLOSE'))).toBe('VALIDATION_FAILED')
  })

  it('settles the doubt of an unanswered order at end of day', () => {
    const engine = prepared()
    engine.setFault('AFTER_OUTGOING_COMMIT')
    run(engine, 'TELLER01', 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: '001400000001', toBank: 'BANK-B', toAccountNo: '7700001', beneficiaryName: 'Synthetic Person', amount: '100000' })
    expect(outcome(batch(engine, 'EOD', '2026-01-30'))).toBe('COMPLETED')
    expect(engine.state.orders.PO1?.status).toBe('IN_DOUBT')
    expect(Object.values(engine.state.exceptions).map((item) => item.type)).toEqual(['RAIL_TIMEOUT'])
  })

  it('opens one exception per failed check and date when an account balance is altered', () => {
    const engine = createEngine()
    const snapshot = JSON.parse(engine.snapshot()) as { state: { accounts: Record<string, { ledgerBalance: string }> } }
    const account = snapshot.state.accounts['001400000001']
    if (account) account.ledgerBalance = '12500001.00'
    engine.restore(JSON.stringify(snapshot))
    expect(reconciliationChecks(engine.state).filter((check) => check.result === 'FAIL')).toMatchObject([{ code: 'SUBLEDGER', difference: '1.00' }])
    for (let count = 0; count < 2; count += 1) expect(run(engine, 'OPER01', 'RECONCILE', {}).result?.checks).toContainEqual({ check: 'SUBLEDGER', result: 'FAIL', difference: '1.00' })
    expect(Object.values(engine.state.exceptions).map((item) => item.type)).toEqual(['SUBLEDGER'])
  })

  it('adds up the trial balance differences of every branch and currency', () => {
    const engine = createEngine()
    const snapshot = JSON.parse(engine.snapshot()) as { state: { journals: { lines: { branch: string; gl: string; currency: string; amount: string }[] }[] } }
    // Three too much and one too little in rupiah, half a dollar too much: 3 + 1 + 0.50 without conversion.
    for (const [branch, currency, change] of [['001', 'IDR', 3], ['002', 'IDR', -1], ['001', 'USD', 0.5]] as const) {
      const vault = snapshot.state.journals.flatMap((journal) => journal.lines).find((line) => line.gl === '1010' && line.branch === branch && line.currency === currency)
      if (!vault) throw new Error(`no vault line for ${branch} ${currency}`)
      vault.amount = (Number(vault.amount) + change).toFixed(2)
    }
    engine.restore(JSON.stringify(snapshot))
    expect(reconciliationChecks(engine.state).filter((check) => check.result === 'FAIL')).toMatchObject([{ code: 'TRIAL_BALANCE', difference: '4.50' }])
    run(engine, 'OPER01', 'RECONCILE', {})
    expect(Object.values(engine.state.exceptions)).toMatchObject([{ type: 'TRIAL_BALANCE', amount: '4.50', currency: null }])
  })
})

describe('audit trail', () => {
  it('records a replay with its own correlation identifier', () => {
    const engine = createEngine()
    for (let count = 0; count < 2; count += 1) run(engine, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1000' }, { key: 'replayed-key-1' })
    const [first, second] = engine.state.audit.slice(-2)
    expect(first).toMatchObject({ outcome: 'POSTED', replayed: false })
    expect(second).toMatchObject({ outcome: 'POSTED', replayed: true, reference: first?.reference, requestKey: 'replayed-key-1' })
    expect(second?.correlationId).not.toBe(first?.correlationId)
  })

  it('seals the previous digest and one line of JSON per record of the view', () => {
    const engine = prepared()
    run(engine, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' }, { key: 'sealed-replay-1' })
    run(engine, 'TELLER02', 'TILL_OPEN', { amount: '1000' }, { key: 'sealed-replay-2' })
    run(engine, 'TELLER02', 'TILL_OPEN', { amount: '1000' }, { key: 'sealed-replay-2' })
    run(engine, 'TELLER02', 'TILL_CLOSE', { countedAmount: '1000' })
    runCycle(engine)
    const lineOf = (row: object) => `{${Object.entries(row).filter(([, value]) => value !== null).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(',')}}`
    const rows = auditRecords(engine.state).toReversed()
    let previous = ''
    for (const seal of engine.state.seals) {
      const lines = rows.filter((row) => row.audit_no >= (seal.firstAuditNo ?? 0) && row.audit_no <= (seal.lastAuditNo ?? 0)).map(lineOf)
      expect(lines).toHaveLength(seal.recordCount)
      if (previous === '') expect(lines.map((line) => /"replayed":"([YN])"/.exec(line)?.[1]).filter((mark) => mark === 'Y')).toHaveLength(1)
      expect(lines[0]).toMatch(/^{"audit_no":\d+,"branch_code":"\d{3}","business_date":"2026-/)
      expect(createHash('sha256').update(`${previous}\n${lines.join('\n')}`).digest('hex')).toBe(seal.digest)
      previous = seal.digest
    }
  })
})

describe('audit seals', () => {
  const engine = runCycle(prepared())
  type Snapshot = { state: { audit: Record<string, unknown>[]; seals: Record<string, unknown>[] } }
  const tampered = (change: (state: Snapshot['state']) => void): boolean[] => {
    const snapshot = JSON.parse(engine.snapshot()) as Snapshot
    change(snapshot.state)
    const copy = createEngine()
    copy.restore(JSON.stringify(snapshot))
    return verifySeals(copy.state).map((seal) => seal.intact)
  }

  it('chains one seal per end of day', () => {
    expect(tampered(() => undefined)).toEqual([true, true])
    expect(engine.state.seals[1]?.previousDigest).toBe(engine.state.seals[0]?.digest)
  })

  it.each([
    ['changed', (state: Snapshot['state']) => { (state.audit[0] as { userId: string }).userId = 'TELLER02' }, [false, true]],
    ['removed', (state: Snapshot['state']) => { state.audit.splice(0, 1) }, [false, true]],
    ['changed later', (state: Snapshot['state']) => { (state.audit[1] as { outcome: string }).outcome = 'REJECTED' }, [true, false]],
    ['replay mark', (state: Snapshot['state']) => { (state.audit[0] as { replayed: boolean }).replayed = true }, [false, true]],
    ['resealed', (state: Snapshot['state']) => { (state.seals[0] as { digest: string }).digest = 'f'.repeat(64) }, [false, false]],
  ] as const)('notices a %s record', (_name, change, expected) => {
    expect(tampered(change)).toEqual(expected)
  })
})

describe('opening the bank on another day', () => {
  it('refuses a day without business and a day before the seeded deposit', () => {
    expect(createEngine({ businessDate: '2026-01-02' }).state.day.businessDate).toBe('2026-01-02')
    for (const businessDate of ['2025-12-30', '2026-01-03']) expect(() => createEngine({ businessDate })).toThrow(RangeError)
  })
})
