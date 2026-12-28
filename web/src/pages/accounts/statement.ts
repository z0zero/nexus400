import type { DataOf } from '@/data/contract'
import { addDays, addMonths, daysBetween, isIsoDate } from '@/lib/dates'

export type Statement = DataOf<'accounts/{accountNo}/statement'>

export interface Range {
  from: string
  to: string
}

export type RangeProblem = 'FORMAT' | 'ORDER' | 'FUTURE' | 'LENGTH'

/** Calendar days one statement may cover, both ends included, after the contract. */
export const MAX_DAYS = 366

export function rangeProblem({ from, to }: Range, businessDate: string): RangeProblem | undefined {
  if (!isIsoDate(from) || !isIsoDate(to)) return 'FORMAT'
  if (to > businessDate) return 'FUTURE'
  if (from > to) return 'ORDER'
  return daysBetween(from, to) + 1 > MAX_DAYS ? 'LENGTH' : undefined
}

export const PERIODS = ['MONTH', 'LAST_MONTH', 'QUARTER'] as const
export type Period = (typeof PERIODS)[number]

const firstOfMonth = (date: string): string => `${date.slice(0, 7)}-01`

/** The usual periods, counted from the business date and not from the clock. */
export function periodRange(period: Period, businessDate: string): Range {
  const month = firstOfMonth(businessDate)
  if (period === 'MONTH') return { from: month, to: businessDate }
  if (period === 'LAST_MONTH') return { from: addMonths(month, -1), to: addDays(month, -1) }
  return { from: addDays(businessDate, -89), to: businessDate }
}
