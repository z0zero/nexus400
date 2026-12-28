import products from '@contracts/catalog/products.json'
import type { DataOf } from '@/data/contract'
import { addDays, addMonths, daysBetween, isIsoDate } from '@/lib/dates'

export type Statement = DataOf<'accounts/{accountNo}/statement'>

const LOANS: ReadonlySet<string> = new Set(products.products.flatMap(({ code, kind }) => (kind === 'LOAN' ? [code] : [])))

/** The customer owes the balance of a loan, so its debits raise the balance and its credits lower it. */
export const raises = ({ productCode }: Pick<Statement, 'productCode'>, drCr: 'D' | 'C'): boolean => (drCr === 'D') === LOANS.has(productCode)

export interface Movement {
  label: 'opening' | 'credits' | 'debits'
  value: string
  sign?: '+' | '\u2212'
}

/** What the closing balance is made of, in an order that adds up from left to right. */
export function movementsOf(statement: Pick<Statement, 'productCode' | 'opening' | 'totals'>): readonly Movement[] {
  const { opening, totals } = statement
  const debits = { label: 'debits', value: totals.debitAmount } as const
  const credits = { label: 'credits', value: totals.creditAmount } as const
  const [up, down] = raises(statement, 'D') ? [debits, credits] : [credits, debits]
  return [{ label: 'opening', value: opening }, { ...up, sign: '+' }, { ...down, sign: '\u2212' }]
}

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
