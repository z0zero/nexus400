/** Operational exceptions: opened by cash differences, rail timeouts and failed reconciliation checks. */
import type { CommandContext } from './context'
import type { EngineState, OperationalException } from './types'

type Opening = Pick<OperationalException, 'type' | 'branch' | 'amount' | 'currency' | 'sourceRef' | 'detail'>

/** The part of a command context that opening an exception needs. */
export type ExceptionContext = Pick<CommandContext, 'state' | 'work' | 'now'>

export function openException(context: ExceptionContext, item: Opening): string {
  const { state, work } = context
  const number = state.sequences.exception + 1
  const exceptionId = `EX${number}`
  work.patch(state.sequences, { exception: number })
  work.put(state.exceptions, exceptionId, {
    ...item, exceptionId, businessDate: state.day.businessDate, status: 'OPEN',
    openedAt: context.now(), resolvedBy: null, resolvedAt: null, resolutionNote: null,
  })
  return exceptionId
}

export function hasOpenException(state: EngineState, type: string, sourceRef: string): boolean {
  return Object.values(state.exceptions).some((item) => item.type === type && item.sourceRef === sourceRef && item.status === 'OPEN')
}

/** Resolved by what ended their cause, so nobody wrote a note. */
export function resolveExceptions(context: CommandContext, type: string, sourceRef: string): void {
  for (const item of Object.values(context.state.exceptions)) {
    if (item.type !== type || item.sourceRef !== sourceRef || item.status !== 'OPEN') continue
    context.work.patch(item, { status: 'RESOLVED', resolvedBy: context.user.userId, resolvedAt: context.now() })
  }
}
