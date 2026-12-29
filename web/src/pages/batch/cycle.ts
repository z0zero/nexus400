import type { DataOf, Schemas } from '@/data/contract'
import { lastBusinessDayOfMonth, lastBusinessDayOfYear, nextBusinessDay } from '@/data/calendar'

export type BatchKind = Schemas['BatchKind']
export type StepName = Schemas['BatchStepName']
export type BatchRun = Schemas['BatchRun']
type BusinessDay = DataOf<'system/business-day'>

/** Steps per batch in execution order, from section 8 of the contract. A run lists its own steps. */
export const STEPS: Readonly<Record<BatchKind, readonly StepName[]>> = {
  EOD: ['PRECHECK', 'EXPIRE_APPROVALS', 'LOAN_AUTODEBIT', 'SAVINGS_ACCRUAL', 'TD_ACCRUAL', 'DORMANCY', 'RECONCILE', 'GL_SNAPSHOT', 'AUDIT_SEAL', 'CLOSE_DAY'],
  EOM: ['PRECHECK', 'INTEREST_CAPITALISATION', 'MONTHLY_FEE', 'RECONCILE', 'GL_SNAPSHOT'],
  EOY: ['PRECHECK', 'PL_CLOSE', 'RECONCILE', 'GL_SNAPSHOT'],
  SOD: ['PRECHECK', 'ROLL_DATE', 'TD_MATURITY', 'LOAN_DUE', 'OPEN_DAY'],
}

export type StopState = 'DONE' | 'STOPPED' | 'RUNNING' | 'NEXT' | 'WAITING' | 'NOT_DUE'

export interface CycleStop {
  kind: BatchKind
  /** The business date the batch runs for. For a batch that is not due: the date it is due. */
  businessDate: string
  state: StopState
}

/** The date this cycle closes. A start of day that stopped after its second step has already moved the business date. */
function closingDate(day: BusinessDay, runs: readonly BatchRun[]): string {
  const { kind, businessDate } = day.requiredBatch
  const alreadyMoved = kind === 'SOD' && businessDate === day.businessDate
  return (alreadyMoved && runs.find((run) => run.kind === 'EOD')?.businessDate) || day.businessDate
}

/** The four batches around one business date, and where the bank stands in them. */
export function cycleOf(day: BusinessDay, runs: readonly BatchRun[]): readonly CycleStop[] {
  const date = closingDate(day, runs)
  const due: Record<BatchKind, string> = { EOD: date, EOM: lastBusinessDayOfMonth(date), EOY: lastBusinessDayOfYear(date), SOD: nextBusinessDay(date) }
  const stateOf = (kind: BatchKind): StopState => {
    const run = runs.find((item) => item.kind === kind && item.businessDate === due[kind])
    if (run?.status === 'COMPLETED') return 'DONE'
    if (run?.status === 'RUNNING') return 'RUNNING'
    if (run) return 'STOPPED'
    if (day.requiredBatch.kind === kind) return 'NEXT'
    return kind === 'SOD' || due[kind] === date ? 'WAITING' : 'NOT_DUE'
  }
  return (['EOD', 'EOM', 'EOY', 'SOD'] as const).map((kind) => ({ kind, businessDate: due[kind], state: stateOf(kind) }))
}

/** The batch that has to finish right before a start of day. */
export const lastBeforeStart = (stops: readonly CycleStop[]): BatchKind => stops.findLast(({ kind, state }) => kind !== 'SOD' && state !== 'NOT_DUE')?.kind ?? 'EOD'
