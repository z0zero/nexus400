import type { DataOf } from '@/data/contract'
import { addDays, addMonths, daysBetween, isIsoDate } from '@/engine/calendar'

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

const COLUMNS = ['account_no', 'currency', 'business_date', 'posted_at', 'reference', 'line_no', 'txn_code', 'channel', 'description', 'debit', 'credit', 'balance'] as const

/** A spreadsheet runs a cell that starts with one of these. The apostrophe makes it plain text. */
const quoteFormula = (text: string): string => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text)
const cell = (text: string): string => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)

/**
 * The statement as comma-separated values after RFC 4180. Amounts are plain decimals with a point, as in the contract,
 * so that a program can read them. The first row carries the opening balance.
 */
export function statementCsv(statement: Statement): string {
  const { accountNo, currency } = statement
  const rows = [
    COLUMNS,
    [accountNo, currency, statement.from, '', '', '', '', '', 'Opening balance', '', '', statement.opening],
    ...statement.lines.map((line) => [
      accountNo,
      currency,
      line.businessDate,
      line.postedAt,
      line.reference,
      String(line.lineNo),
      line.txnCode,
      line.channel,
      quoteFormula(line.narrative ?? ''),
      line.drCr === 'D' ? line.amount : '',
      line.drCr === 'C' ? line.amount : '',
      line.balanceAfter,
    ]),
  ]
  return `${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`
}

export const csvName = ({ accountNo, from, to }: Statement): string => `statement-${accountNo}-${from}-${to}.csv`

/** Hands the text to the browser as a file. Nothing leaves this computer. */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
