import limits from '@contracts/catalog/limits.json'
import parameterCatalog from '@contracts/catalog/parameters.json'
import type { CommandOutcome } from '@/data/client'
import type { CommandResult, PayloadOf } from '@/data/contract'
import { newRequestKey } from '@/data/intent'
import { openLabBank, type LabBank } from '@/data/lab'
import { subtract, toMinor, type Decimal } from '@/lib/money'
import { alterCopy, isIntact, readSealed, verifyChain } from '@/pages/audit/seal'
import { LockTable } from './locks'

export const EXPERIMENT_IDS = ['interruption', 'lost-reply', 'unanswered', 'restart', 'deadlock', 'repeat', 'changed', 'withdrawals', 'self-approval', 'unbalanced', 'closed-day', 'seal'] as const
export type ExperimentId = (typeof EXPERIMENT_IDS)[number]
export type Stage = 'before' | 'after' | 'stopped' | 'lost' | 'repeated' | 'changed' | 'own' | 'second' | 'restarted' | 'undisturbed' | 'sealed' | 'altered' | 'undone' | 'retried' | 'exhausted' | 'closed' | 'refused' | 'reopened'
export type Measure = 'balance' | 'till' | 'clearing' | 'interest' | 'journals' | 'difference' | 'doubt' | 'requests' | 'steps' | 'maker' | 'stored' | 'recomputed' | 'posted'

/** One thing that was sent, and the answer to it. A step with a count stands for that many equal answers. */
export interface Step {
  by?: string
  /** DEADLOCK is an attempt the lock model undid. The engine of the browser never answers it. */
  answer: CommandResult['status'] | 'UNKNOWN' | 'PASS' | 'FAIL' | 'DEADLOCK'
  symbol?: string
  /** Journal or approval request the answer names. */
  reference?: string
  replayed?: boolean
  count?: number
  values?: Readonly<Record<string, string | number>>
}

export interface Reading {
  measure: Measure
  /** Whose balance or interest it is. */
  name?: string
  kind: 'money' | 'count' | 'text' | 'digest' | 'date'
  value: string
}

/** One measure over all stages of the experiment. */
export interface Row extends Omit<Reading, 'value'> {
  values: readonly string[]
}

export interface Observation {
  steps: readonly Step[]
  stages: readonly Stage[]
  rows: readonly Row[]
  /** The rule survived. Worked out from the answers and the readings, never assumed. */
  held: boolean
}

export type Place = 'transfer' | 'reconciliation' | 'batch' | 'journal' | 'approvals' | 'audit'

export interface Experiment {
  id: ExperimentId
  /** Shared scenario of the contract with the same case. The seal has none, it is described in the contract itself. */
  scenario?: string
  /** SIMULATION: every answer comes from the engine in this tab. MODEL: the cause of the failure is a model beside it. */
  basis: 'SIMULATION' | 'MODEL'
  /** Where the same rule works in the bank of the visitor. */
  place: Place
  /** Amounts the texts name. They are the ones the experiment sends. */
  amounts: Readonly<Record<string, Decimal>>
  run: () => Promise<Observation>
}

const DINA = '001400000001'
const RAKA = '001400000002'
const SARI = '001400000005'
const BAHARI = '003410000001'
const JOKO = '003400000001'
/** Business date of the core seed. */
export const DATE = '2026-01-30'
/** The business day after it. A weekend lies between them. */
export const NEXT_DATE = '2026-02-02'
export const FAILING_STEP = 'TD_ACCRUAL'

const MILLION = '1000000.00'
const SMALL = '100000.00'
const OTHER = '9000000.00'
const LARGE = '300000000.00'
const CREDIT = '900000.00'
const TILL = '100000000.00'

/** Reads the books of the whole bank and never posts here. */
const READER = 'FINANCE01'

const transferOf = (amount: string): PayloadOf<'TRANSFER_INTERNAL'> => ({ fromAccountNo: DINA, toAccountNo: RAKA, amount })

const resultStep = ({ status, error, reference, approvalId, replayed }: CommandResult, by: string): Step => ({ by, answer: status, symbol: error?.symbol, reference: reference ?? approvalId ?? undefined, replayed })

const answerOf = (outcome: CommandOutcome, by: string): Step => (outcome.kind === 'RESULT' ? resultStep(outcome.result, by) : { by, answer: 'UNKNOWN' })

const resultOf = (outcome: CommandOutcome): CommandResult => {
  if (outcome.kind !== 'RESULT') throw new Error('The lab expected an answer')
  return outcome.result
}

async function balances(bank: LabBank, ...accounts: readonly string[]): Promise<Reading[]> {
  const found = await Promise.all(accounts.map((accountNo) => bank.readAs(READER, 'accounts/{accountNo}', { accountNo })))
  return found.map(({ customerName, ledgerBalance }) => ({ measure: 'balance', name: customerName, kind: 'money', value: ledgerBalance }))
}

/** What every experiment watches: how many journals there are, and that debits still equal credits. */
async function books(bank: LabBank): Promise<Reading[]> {
  const { total } = await bank.readAs(READER, 'journals', { size: 1 })
  const { totals } = await bank.readAs(READER, 'gl/trial-balance', {})
  const rupiah = totals.find(({ currency }) => currency === 'IDR')
  // Without a total there is nothing to say about balance, so this may not pass as zero.
  if (!rupiah) throw new Error('The lab found no trial balance')
  return [
    { measure: 'journals', kind: 'count', value: String(total) },
    { measure: 'difference', kind: 'money', value: rupiah.difference },
  ]
}

const observe = async (bank: LabBank, ...accounts: readonly string[]) => [...(await balances(bank, ...accounts)), ...(await books(bank))]

/** Puts the readings of all stages side by side. Every stage reads the same measures in the same order. */
const rowsOf = (stages: readonly (readonly Reading[])[]): Row[] => stages[0]!.map(({ measure, name, kind }, index) => ({ measure, name, kind, values: stages.map((readings) => readings[index]!.value) }))

const same = (left: readonly Reading[], right: readonly Reading[]): boolean => left.every(({ value }, index) => value === right[index]!.value)
const valueOf = (readings: readonly Reading[], measure: Measure, position = 0): string => readings.filter((reading) => reading.measure === measure)[position]!.value
/** Growth of a measure in minor units, or in pieces for a count. */
const growth = (from: readonly Reading[], to: readonly Reading[], measure: Measure, position = 0): bigint => toMinor(valueOf(to, measure, position)) - toMinor(valueOf(from, measure, position))
const journalsAdded = (from: readonly Reading[], to: readonly Reading[]): number => Number(valueOf(to, 'journals')) - Number(valueOf(from, 'journals'))
/** One journal, and exactly this amount left the first account and reached the second. */
const movedOnce = (from: readonly Reading[], to: readonly Reading[], amount: Decimal): boolean =>
  journalsAdded(from, to) === 1 && growth(from, to, 'balance', 0) === -toMinor(amount) && growth(from, to, 'balance', 1) === toMinor(amount)
const balanced = (...stages: readonly (readonly Reading[])[]): boolean => stages.every((readings) => toMinor(valueOf(readings, 'difference')) === 0n)

async function interruption(): Promise<Observation> {
  const bank = openLabBank()
  const key = newRequestKey()
  const before = await observe(bank, DINA, RAKA)
  bank.controls.setFault('AFTER_DEBIT')
  const stopped = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const between = await observe(bank, DINA, RAKA)
  const again = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const after = await observe(bank, DINA, RAKA)
  return {
    steps: [stopped, again],
    stages: ['before', 'stopped', 'repeated'],
    rows: rowsOf([before, between, after]),
    held: stopped.answer === 'FAILED' && same(before, between) && again.answer === 'POSTED' && movedOnce(between, after, MILLION) && balanced(before, between, after),
  }
}

async function lostReply(): Promise<Observation> {
  const bank = openLabBank()
  const key = newRequestKey()
  const before = await observe(bank, DINA, RAKA)
  bank.controls.setNetwork('LOSE_REPLY')
  const lost = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const between = await observe(bank, DINA, RAKA)
  bank.controls.actAs('TELLER01')
  const stored = await bank.client.storedResult(key)
  if (!stored) throw new Error('The lab found no stored result')
  const checked = resultStep(stored, 'TELLER01')
  const again = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const after = await observe(bank, DINA, RAKA)
  return {
    steps: [lost, checked, again],
    stages: ['before', 'lost', 'repeated'],
    rows: rowsOf([before, between, after]),
    held: lost.answer === 'UNKNOWN' && again.replayed === true && again.reference === checked.reference && same(between, after) && movedOnce(before, after, MILLION) && balanced(before, after),
  }
}

async function unanswered(): Promise<Observation> {
  const bank = openLabBank()
  const key = newRequestKey()
  // The synthetic rail leaves every destination that ends in 888 without an answer.
  const payload: PayloadOf<'EXTERNAL_TRANSFER'> = { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'Synthetic Bank', toAccountNo: '7700000888', beneficiaryName: 'Synthetic Beneficiary', amount: MILLION }
  const look = async (): Promise<Reading[]> => {
    const { rows } = await bank.readAs(READER, 'gl/trial-balance', {})
    const { total } = await bank.readAs('BACKOFC01', 'payments/orders', { status: 'IN_DOUBT', size: 1 })
    return [
      ...(await balances(bank, DINA)),
      { measure: 'clearing', kind: 'money', value: rows.find(({ gl, currency }) => gl === '2310' && currency === 'IDR')?.closingCredit ?? '0.00' },
      { measure: 'doubt', kind: 'count', value: String(total) },
      ...(await books(bank)),
    ]
  }
  const before = await look()
  const sent = answerOf(await bank.send('TELLER01', 'EXTERNAL_TRANSFER', payload, key), 'TELLER01')
  const between = await look()
  const again = answerOf(await bank.send('TELLER01', 'EXTERNAL_TRANSFER', payload, key), 'TELLER01')
  const after = await look()
  return {
    steps: [sent, again],
    stages: ['before', 'after', 'repeated'],
    rows: rowsOf([before, between, after]),
    held: again.replayed === true && same(between, after) && valueOf(after, 'doubt') === '1' && growth(before, after, 'clearing') === toMinor(MILLION) && balanced(before, after),
  }
}

/** The last business day of January, with and without a stop. Both banks have to end alike. */
async function restart(): Promise<Observation> {
  const look = async (bank: LabBank): Promise<Reading[]> => {
    const { items } = await bank.readAs('OPER01', 'batch/runs', { size: 1 })
    const run = items[0] && (await bank.readAs('OPER01', 'batch/runs/{runId}', { runId: items[0].runId }))
    const { customerName, accruedPosted } = await bank.readAs(READER, 'accounts/{accountNo}', { accountNo: DINA })
    return [
      { measure: 'steps', kind: 'count', value: String(run?.steps.filter(({ status }) => status === 'COMPLETED').length ?? 0) },
      { measure: 'interest', name: customerName, kind: 'money', value: accruedPosted },
      ...(await books(bank)),
    ]
  }
  const prepare = async () => {
    const bank = openLabBank()
    await bank.send('TELLER01', 'TILL_CLOSE', { countedAmount: TILL }, newRequestKey())
    return bank
  }
  const bank = await prepare()
  const before = await look(bank)
  const stopped = answerOf(await bank.send('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: DATE, failAtStep: FAILING_STEP }, newRequestKey()), 'OPER01')
  const between = await look(bank)
  const resumed = answerOf(await bank.send('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: DATE }, newRequestKey()), 'OPER01')
  const after = await look(bank)
  const other = await prepare()
  const whole = answerOf(await other.send('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: DATE }, newRequestKey()), 'OPER01')
  const undisturbed = await look(other)
  return {
    steps: [stopped, resumed, whole],
    stages: ['before', 'stopped', 'restarted', 'undisturbed'],
    rows: rowsOf([before, between, after, undisturbed]),
    held: stopped.answer === 'FAILED' && resumed.answer === 'COMPLETED' && same(after, undisturbed) && balanced(before, between, after),
  }
}

/** Attempts the contract allows for one command that loses a conflict in the database. */
export const MAX_ATTEMPTS = Number(parameterCatalog.parameters.find(({ key }) => key === 'retry.maxAttempts')!.value)

/**
 * The engine of this tab runs one command after another, so no lock is ever contested in it. A model of the locks decides
 * when the transfer has to start over. The transfer reaches the engine only once the model has granted both accounts.
 */
async function deadlock(): Promise<Observation> {
  const bank = openLabBank()
  const locks = new LockTable()
  const send = (key: string) => bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key)
  /** One attempt in the lock order of the contract: ascending account numbers. The other program goes the opposite way. */
  const attempt = async (key: string, disturbed: boolean): Promise<Step> => {
    if (disturbed) locks.request('other', RAKA)
    const granted = [DINA, RAKA].every((account) => locks.request('transfer', account) === 'GRANTED')
    if (granted) {
      const step = answerOf(await send(key), 'TELLER01')
      locks.release('transfer')
      return step
    }
    const circle = locks.request('other', DINA) === 'DEADLOCK'
    // The database ends one of the two. Here it is always the transfer, the case the engine has to cope with.
    locks.release('transfer')
    locks.release('other')
    return { by: 'TELLER01', answer: circle ? 'DEADLOCK' : 'UNKNOWN' }
  }
  const before = await observe(bank, DINA, RAKA)
  const key = newRequestKey()
  const lost = await attempt(key, true)
  const undone = await observe(bank, DINA, RAKA)
  const again = await attempt(key, false)
  const retried = await observe(bank, DINA, RAKA)
  const attempts: Step[] = []
  const second = newRequestKey()
  while (attempts.length < MAX_ATTEMPTS) attempts.push(await attempt(second, true))
  const exhausted = await observe(bank, DINA, RAKA)
  return {
    steps: [lost, again, { by: 'TELLER01', answer: 'FAILED', symbol: 'CONCURRENCY_EXHAUSTED', count: attempts.length, values: { count: attempts.length } }],
    stages: ['before', 'undone', 'retried', 'exhausted'],
    rows: rowsOf([before, undone, retried, exhausted]),
    held:
      lost.answer === 'DEADLOCK' && same(before, undone) && again.answer === 'POSTED' && movedOnce(undone, retried, MILLION) &&
      attempts.every(({ answer }) => answer === 'DEADLOCK') && same(retried, exhausted) && balanced(before, undone, retried, exhausted),
  }
}

const ARRIVALS = 100

async function repeat(): Promise<Observation> {
  const bank = openLabBank()
  const key = newRequestKey()
  const before = await observe(bank, DINA, RAKA)
  const first = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(SMALL), key), 'TELLER01')
  const others: Step[] = []
  for (let count = 1; count < ARRIVALS; count += 1) others.push(answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(SMALL), key), 'TELLER01'))
  const after = await observe(bank, DINA, RAKA)
  const replays = others.filter(({ replayed, reference }) => replayed && reference === first.reference)
  return {
    steps: [first, { ...others[0]!, count: replays.length, values: { count: replays.length } }],
    stages: ['before', 'after'],
    rows: rowsOf([before, after]),
    held: replays.length === ARRIVALS - 1 && movedOnce(before, after, SMALL) && balanced(before, after),
  }
}

async function changed(): Promise<Observation> {
  const bank = openLabBank()
  const key = newRequestKey()
  const before = await observe(bank, DINA, RAKA)
  const first = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const between = await observe(bank, DINA, RAKA)
  const other = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(OTHER), key), 'TELLER01')
  const after = await observe(bank, DINA, RAKA)
  return {
    steps: [first, other],
    stages: ['before', 'after', 'changed'],
    rows: rowsOf([before, between, after]),
    held: movedOnce(before, between, MILLION) && other.symbol === 'IDEMPOTENCY_KEY_REUSED' && same(between, after) && balanced(before, after),
  }
}

async function withdrawals(): Promise<Observation> {
  const bank = openLabBank()
  const look = async (): Promise<Reading[]> => {
    const { items } = await bank.readAs('TELLER01', 'tills', { user: 'TELLER01' })
    return [...(await balances(bank, SARI)), { measure: 'till', kind: 'money', value: items[0]!.expectedAmount }, ...(await books(bank))]
  }
  const before = await look()
  const answers: Step[] = []
  let lowest = toMinor(valueOf(before, 'balance'))
  for (let count = 0; count < ARRIVALS; count += 1) {
    answers.push(answerOf(await bank.send('TELLER01', 'CASH_WITHDRAWAL', { accountNo: SARI, amount: SMALL }, newRequestKey()), 'TELLER01'))
    const now = toMinor((await balances(bank, SARI))[0]!.value)
    if (now < lowest) lowest = now
  }
  const after = await look()
  const paid = answers.filter(({ answer }) => answer === 'POSTED')
  const refused = answers.filter(({ symbol }) => symbol === 'INSUFFICIENT_FUNDS')
  const group = (steps: readonly Step[]): Step => ({ ...steps[0]!, reference: undefined, count: steps.length, values: { count: steps.length } })
  return {
    steps: [group(paid), group(refused)],
    stages: ['before', 'after'],
    rows: rowsOf([before, after]),
    held: paid.length + refused.length === ARRIVALS && lowest >= 0n && growth(before, after, 'balance') === growth(before, after, 'till') && journalsAdded(before, after) === paid.length && balanced(before, after),
  }
}

async function selfApproval(): Promise<Observation> {
  const bank = openLabBank()
  const look = async (): Promise<Reading[]> => {
    const { total } = await bank.readAs(READER, 'approvals', { status: 'PENDING', size: 1 })
    return [...(await balances(bank, BAHARI, JOKO)), { measure: 'requests', kind: 'count', value: String(total) }, ...(await books(bank))]
  }
  const before = await look()
  const asked = resultOf(await bank.send('HEADTLR01', 'TRANSFER_INTERNAL', { fromAccountNo: BAHARI, toAccountNo: JOKO, amount: LARGE }, newRequestKey()))
  const approvalId = asked.approvalId ?? ''
  const own = answerOf(await bank.send('HEADTLR01', 'APPROVE', { approvalId }, newRequestKey()), 'HEADTLR01')
  const between = await look()
  const second = answerOf(await bank.send('BRMGR01', 'APPROVE', { approvalId }, newRequestKey()), 'BRMGR01')
  const after = await look()
  return {
    steps: [resultStep(asked, 'HEADTLR01'), own, second],
    stages: ['before', 'own', 'second'],
    rows: rowsOf([before, between, after]),
    held: own.symbol === 'SELF_APPROVAL_FORBIDDEN' && journalsAdded(before, between) === 0 && second.answer === 'POSTED' && movedOnce(between, after, LARGE) && balanced(before, between, after),
  }
}

async function unbalanced(): Promise<Observation> {
  const bank = openLabBank()
  const look = async (): Promise<Reading[]> => {
    const { total } = await bank.readAs(READER, 'approvals', { status: 'PENDING', size: 1 })
    return [{ measure: 'requests', kind: 'count', value: String(total) }, ...(await books(bank))]
  }
  const line = (gl: string, drCr: 'D' | 'C', amount: string) => ({ branch: '001', gl, currency: 'IDR', drCr, amount }) as const
  const before = await look()
  const tried = answerOf(
    await bank.send('FINANCE01', 'GL_JOURNAL', { narrative: 'Failure lab', lines: [line('5900', 'D', MILLION), line('2990', 'C', CREDIT)] }, newRequestKey()),
    'FINANCE01',
  )
  const after = await look()
  return { steps: [tried], stages: ['before', 'after'], rows: rowsOf([before, after]), held: tried.symbol === 'UNBALANCED_JOURNAL' && same(before, after) && balanced(before, after) }
}

/** The day ends before the transfer arrives. The same request posts as soon as the next day is open. */
async function closedDay(): Promise<Observation> {
  const bank = openLabBank()
  const key = newRequestKey()
  const look = async (): Promise<Reading[]> => {
    const { items } = await bank.readAs(READER, 'journals', { size: 1 })
    return [...(await balances(bank, DINA, RAKA)), { measure: 'posted', kind: 'date', value: items[0]!.businessDate }, ...(await books(bank))]
  }
  const batch = async (kind: 'EOD' | 'EOM' | 'SOD', businessDate: string) => answerOf(await bank.send('OPER01', 'BATCH_RUN', { kind, businessDate }, newRequestKey()), 'OPER01')
  await bank.send('TELLER01', 'TILL_CLOSE', { countedAmount: TILL }, newRequestKey())
  const ended = await batch('EOD', DATE)
  const closed = await look()
  const early = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const refused = await look()
  const monthEnd = await batch('EOM', DATE)
  const opened = await batch('SOD', NEXT_DATE)
  const reopened = await look()
  const again = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), key), 'TELLER01')
  const after = await look()
  return {
    steps: [ended, early, monthEnd, opened, again],
    stages: ['closed', 'refused', 'reopened', 'repeated'],
    rows: rowsOf([closed, refused, reopened, after]),
    held:
      early.symbol === 'BUSINESS_DAY_CLOSED' && same(closed, refused) && [ended, monthEnd, opened].every(({ answer }) => answer === 'COMPLETED') &&
      movedOnce(reopened, after, MILLION) && valueOf(refused, 'posted') === DATE && valueOf(after, 'posted') === NEXT_DATE && balanced(closed, refused, reopened, after),
  }
}

/** The records of the lab bank stay as they are, like in every engine. Only a copy in this page is changed. */
async function seal(): Promise<Observation> {
  const bank = openLabBank()
  const posted = answerOf(await bank.send('TELLER01', 'TRANSFER_INTERNAL', transferOf(MILLION), newRequestKey()), 'TELLER01')
  await bank.send('TELLER01', 'TILL_CLOSE', { countedAmount: TILL }, newRequestKey())
  const sealed = answerOf(await bank.send('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: DATE }, newRequestKey()), 'OPER01')
  bank.controls.actAs('AUDITOR01')
  const { seals, records } = await readSealed(bank.client)
  const target = records.find(({ reference }) => reference === posted.reference)
  if (!target) throw new Error('The lab found no sealed record')
  const intact = (await verifyChain(seals, records)).at(-1)!
  const copy = await alterCopy(seals, records, target.auditNo, 'user', 'NONE')
  const broken = (await verifyChain(copy.seals, copy.records)).at(-1)!
  const look = (maker: string, check: typeof intact): Reading[] => [
    { measure: 'maker', kind: 'text', value: maker },
    { measure: 'stored', kind: 'digest', value: check.seal.digest },
    { measure: 'recomputed', kind: 'digest', value: check.recomputed },
  ]
  return {
    steps: [posted, sealed, { by: 'AUDITOR01', answer: isIntact(intact) ? 'PASS' : 'FAIL' }, { answer: isIntact(broken) ? 'PASS' : 'FAIL', values: { no: target.auditNo, from: copy.before.userId, to: copy.after?.userId ?? '' } }],
    stages: ['sealed', 'altered'],
    rows: rowsOf([look(copy.before.userId, intact), look(copy.after?.userId ?? '', broken)]),
    held: isIntact(intact) && !isIntact(broken),
  }
}

export const EXPERIMENTS: readonly { group: 'interrupted' | 'repeated' | 'forbidden'; experiments: readonly Experiment[] }[] = [
  {
    group: 'interrupted',
    experiments: [
      { id: 'interruption', scenario: 'SC-057', basis: 'SIMULATION', place: 'transfer', amounts: { amount: MILLION }, run: interruption },
      { id: 'lost-reply', scenario: 'SC-006', basis: 'SIMULATION', place: 'transfer', amounts: { amount: MILLION }, run: lostReply },
      { id: 'unanswered', scenario: 'SC-019', basis: 'SIMULATION', place: 'reconciliation', amounts: { amount: MILLION, fee: limits.rails.find(({ rail }) => rail === 'BIFAST')!.fee }, run: unanswered },
      { id: 'restart', scenario: 'SC-014', basis: 'SIMULATION', place: 'batch', amounts: {}, run: restart },
      { id: 'deadlock', basis: 'MODEL', place: 'transfer', amounts: { amount: MILLION }, run: deadlock },
    ],
  },
  {
    group: 'repeated',
    experiments: [
      { id: 'repeat', scenario: 'SC-005', basis: 'SIMULATION', place: 'journal', amounts: { amount: SMALL }, run: repeat },
      { id: 'changed', scenario: 'SC-006', basis: 'SIMULATION', place: 'transfer', amounts: { amount: MILLION, other: OTHER }, run: changed },
      { id: 'withdrawals', scenario: 'SC-004', basis: 'SIMULATION', place: 'journal', amounts: { amount: SMALL, balance: MILLION }, run: withdrawals },
    ],
  },
  {
    group: 'forbidden',
    experiments: [
      { id: 'self-approval', scenario: 'SC-007', basis: 'SIMULATION', place: 'approvals', amounts: { amount: LARGE }, run: selfApproval },
      { id: 'unbalanced', scenario: 'SC-008', basis: 'SIMULATION', place: 'journal', amounts: { amount: MILLION, other: CREDIT, difference: subtract(MILLION, CREDIT) }, run: unbalanced },
      { id: 'closed-day', scenario: 'SC-061', basis: 'SIMULATION', place: 'batch', amounts: { amount: MILLION }, run: closedDay },
      { id: 'seal', basis: 'SIMULATION', place: 'audit', amounts: {}, run: seal },
    ],
  },
]

export const experimentOf = (id: string): Experiment | undefined => ALL.find((experiment) => experiment.id === id)

export const ALL: readonly Experiment[] = EXPERIMENTS.flatMap(({ experiments }) => experiments)
