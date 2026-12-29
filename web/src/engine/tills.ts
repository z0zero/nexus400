/** Till sessions: lookup, expected cash and cash movements. IDR only. */
import type { CommandContext } from './context'
import { type Minor, absolute, formatMoney, parseMoney, sum } from './money'
import type { EngineState, Till } from './types'

export function openTillOf(state: EngineState, userId: string): Till | null {
  return Object.values(state.tills).find((till) => till.userId === userId && till.status === 'OPEN') ?? null
}

export function openTills(state: EngineState): Till[] {
  return Object.values(state.tills).filter((till) => till.status === 'OPEN')
}

export function expectedCash(till: Till): Minor {
  return parseMoney(till.opening) + parseMoney(till.cashIn) - parseMoney(till.cashOut)
}

/** Absolute differences of the sessions a user has closed on the business date. */
export function differencesOfDay(state: EngineState, userId: string): Minor {
  const closed = Object.values(state.tills).filter((till) => till.userId === userId && till.businessDate === state.day.businessDate && till.difference !== null)
  return sum(closed.map((till) => absolute(parseMoney(till.difference ?? '0.00'))))
}

export function moveCash(context: CommandContext, till: Till, direction: 'IN' | 'OUT', amount: Minor): void {
  if (direction === 'IN') context.work.patch(till, { cashIn: formatMoney(parseMoney(till.cashIn) + amount) })
  else context.work.patch(till, { cashOut: formatMoney(parseMoney(till.cashOut) + amount) })
}
