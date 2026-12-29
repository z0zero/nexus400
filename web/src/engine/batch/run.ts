/** Batch orchestration: admission checks, one commit per step, restart at the failed step. */
import { nextBusinessDay, isBusinessDay, isLastBusinessDayOfMonth, isLastBusinessDayOfYear } from '../calendar'
import type { CommandContext } from '../context'
import { EngineError, reject } from '../errors'
import type { Payloads } from '../payloads'
import { openTills } from '../tills'
import type { BatchKind, BatchRun, BatchStep, EngineState } from '../types'
import { type StepWork, batchSteps } from './steps'

type BatchPayload = Payloads['BATCH_RUN']

export const batchStepNames = (kind: BatchKind): string[] => batchSteps[kind].map(([name]) => name)

function findRun(state: EngineState, kind: BatchKind, businessDate: string): BatchRun | null {
  return Object.values(state.batchRuns).find((run) => run.kind === kind && run.businessDate === businessDate) ?? null
}

const isCompleted = (state: EngineState, kind: BatchKind, date: string): boolean => findRun(state, kind, date)?.status === 'COMPLETED'

/** The batches that must have completed on the current date before the next day may start. */
export function requiredBeforeStart(businessDate: string): BatchKind[] {
  const kinds: BatchKind[] = ['EOD']
  if (isLastBusinessDayOfMonth(businessDate)) kinds.push('EOM')
  if (isLastBusinessDayOfYear(businessDate)) kinds.push('EOY')
  return kinds
}

function isInSequence(state: EngineState, kind: BatchKind): boolean {
  const today = state.day.businessDate
  if (kind === 'EOD') return state.day.state === 'OPEN'
  if (kind === 'SOD') return requiredBeforeStart(today).every((item) => isCompleted(state, item, today))
  const before = requiredBeforeStart(today)
  const position = before.indexOf(kind)
  return position > 0 && before.slice(0, position).every((item) => isCompleted(state, item, today))
}

/** The batch the calendar and day state call for next, for operators and the guided flows. */
export function nextBatch(state: EngineState): { kind: BatchKind; businessDate: string } {
  const today = state.day.businessDate
  const resuming = Object.values(state.batchRuns).find((run) => run.status !== 'COMPLETED')
  if (resuming) return { kind: resuming.kind, businessDate: resuming.businessDate }
  const missing = requiredBeforeStart(today).find((kind) => !isCompleted(state, kind, today))
  return missing ? { kind: missing, businessDate: today } : { kind: 'SOD', businessDate: nextBusinessDay(today) }
}

/** Part of the shape check, so it comes before idempotency and every state check. */
export function requireKnownStep({ kind, failAtStep }: BatchPayload): void {
  if (failAtStep !== undefined && !batchStepNames(kind).includes(failAtStep)) reject('VALIDATION_FAILED', { field: 'failAtStep', detail: `${failAtStep} is not a step of ${kind}` })
}

function requireDue(state: EngineState, kind: BatchKind, businessDate: string): void {
  const expected = kind === 'SOD' ? nextBusinessDay(state.day.businessDate) : state.day.businessDate
  if (!isBusinessDay(businessDate) || businessDate !== expected) reject('NOT_BUSINESS_DAY', { field: 'businessDate', detail: `expected ${expected}` })
  if (!isInSequence(state, kind)) reject('BATCH_SEQUENCE', { detail: `${kind} ${businessDate}` })
}

/** Part of the end-of-day precheck. It refuses the command, so the day stays open and no step is recorded as failed. */
function requireClosedTills(state: EngineState): void {
  const open = openTills(state)
  if (open.length > 0) reject('TILLS_STILL_OPEN', { detail: open.map((till) => till.userId).join(', ') })
}

/** Completed already, resume, valid date, sequence, then the open tills that keep the day open. */
function admit(context: CommandContext, { kind, businessDate, failAtStep }: BatchPayload): BatchRun | null {
  const { state } = context
  const earlier = findRun(state, kind, businessDate)
  if (earlier?.status === 'COMPLETED') reject('BATCH_ALREADY_COMPLETED', { detail: `${kind} ${businessDate}` })
  // An unfinished run resumes: a start of day may already have rolled the date.
  if (!earlier) requireDue(state, kind, businessDate)
  if (kind === 'EOD' && failAtStep !== 'PRECHECK' && earlier?.steps[0]?.status !== 'COMPLETED') requireClosedTills(state)
  return earlier
}

function newRun(context: CommandContext, kind: BatchKind, businessDate: string): BatchRun {
  const { state, work } = context
  const number = state.sequences.batchRun + 1
  const runId = `BR${number}`
  work.patch(state.sequences, { batchRun: number })
  work.put(state.batchRuns, runId, {
    runId, kind, businessDate, status: 'RUNNING', startedBy: context.user.userId, startedAt: context.now(), completedAt: null, attemptCount: 0, errorDetail: null,
    steps: batchStepNames(kind).map((name, position): BatchStep => ({
      number: position + 1, name, status: 'PENDING', itemCount: 0, journalCount: 0, attemptCount: 0, startedAt: null, completedAt: null, errorDetail: null,
    })),
  })
  return state.batchRuns[runId] as BatchRun
}

function patchStep(context: CommandContext, run: BatchRun, number: number, changes: Partial<BatchStep>): void {
  context.work.patch(run, { steps: run.steps.map((step) => (step.number === number ? { ...step, ...changes } : step)) })
}

/** Runs one step in its own unit of work. Returns the reason when it failed. */
function runStep(context: CommandContext, run: BatchRun, step: BatchStep, work: StepWork, failAtStep: string | undefined): string | null {
  const { state } = context
  const attemptCount = step.attemptCount + 1
  const startedAt = context.now()
  const journalsBefore = state.journals.length
  try {
    if (step.name === failAtStep) throw new EngineError('FAULT_INJECTED', { detail: `Requested failure at ${step.name}` })
    const itemCount = work(context)
    patchStep(context, run, step.number, {
      status: 'COMPLETED', itemCount, journalCount: state.journals.length - journalsBefore, attemptCount, startedAt, completedAt: context.now(), errorDetail: null,
    })
    context.fault('BEFORE_COMMIT')
    context.work.commit()
    return null
  } catch (error) {
    context.work.rollback()
    const reason = error instanceof EngineError ? `${error.symbol}${error.detail ? `: ${error.detail}` : ''}` : String(error)
    patchStep(context, run, step.number, { status: 'FAILED', attemptCount, startedAt, completedAt: null, errorDetail: reason })
    context.work.patch(run, { status: 'FAILED', errorDetail: `${step.name}: ${reason}` })
    context.work.commit()
    return reason
  }
}

export interface BatchOutcome {
  readonly error: EngineError | null
  readonly result: Readonly<Record<string, unknown>>
}

/** Commits on its own after every step. The caller records the command outcome afterwards. */
export function runBatch(context: CommandContext, payload: BatchPayload): BatchOutcome {
  const { work, user } = context
  const run = admit(context, payload) ?? newRun(context, payload.kind, payload.businessDate)
  work.patch(run, { status: 'RUNNING', attemptCount: run.attemptCount + 1, errorDetail: null })
  work.commit()

  const batchContext: CommandContext = { ...context, user: { ...user, userId: 'BATCH', role: 'OPERATOR' }, channel: 'BATCH', requestKey: null, checker: null, approvalId: null, tillId: null }
  let failed: string | null = null
  for (const [position, [name, stepWork]] of batchSteps[payload.kind].entries()) {
    const step = run.steps[position] as BatchStep
    if (step.status === 'COMPLETED') continue
    const reason = runStep(batchContext, run, step, stepWork, payload.failAtStep)
    if (reason === null) continue
    failed = name
    break
  }
  if (failed === null) {
    work.patch(run, { status: 'COMPLETED', completedAt: context.now() })
    work.commit()
  }
  const steps = run.steps.map(({ name, status, itemCount, journalCount }) => ({ step: name, status, itemCount, journalCount }))
  return {
    error: failed === null ? null : new EngineError('BATCH_STEP_FAILED', { detail: failed }),
    result: { runId: run.runId, runStatus: run.status, steps },
  }
}
