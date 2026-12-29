/** General ledger reports. Every figure is added up from posted journal lines. */
import { BASE_CURRENCY, type GlClass, glAccounts } from '../catalog'
import { signed } from '../journal'
import { type Minor, formatMoney, parseMoney } from '../money'
import type { EngineState, Journal, JournalLine } from '../types'
import { type Totals, TotalsCounter } from './journals'
import { type GlMovementRow, type JournalLineRow, glMovementRow, journalLineRow } from './rows'

interface Sums {
  opening: Minor
  debit: Minor
  credit: Minor
}

const ascending = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const signedAmount = (line: JournalLine): Minor => signed(line, parseMoney(line.amount))
const debitNormal = (kind: GlClass): boolean => kind === 'ASSET' || kind === 'EXPENSE'

/** IDR first, then ascending. */
export const byCurrency = (a: string, b: string): number => (a === b ? 0 : a === BASE_CURRENCY ? -1 : b === BASE_CURRENCY ? 1 : ascending(a, b))

function visitLines(state: EngineState, branch: string | undefined, visit: (line: JournalLine, journal: Journal, position: number) => void): void {
  for (const journal of state.journals) {
    journal.lines.forEach((line, position) => {
      if (branch === undefined || line.branch === branch) visit(line, journal, position)
    })
  }
}

/** Opening before `from`, debits and credits from `from` to `to`, keyed by currency/gl. */
function sumsByGl(state: EngineState, range: { from: string; to: string; branch?: string; skip?: string }): [string, Sums][] {
  const sums = new Map<string, Sums>()
  visitLines(state, range.branch, (line, journal) => {
    if (journal.businessDate > range.to || journal.txnCode === range.skip) return
    const key = `${line.currency}/${line.gl}`
    let entry = sums.get(key)
    if (!entry) sums.set(key, (entry = { opening: 0n, debit: 0n, credit: 0n }))
    if (journal.businessDate < range.from) entry.opening += signedAmount(line)
    else if (line.drCr === 'D') entry.debit += parseMoney(line.amount)
    else entry.credit += parseMoney(line.amount)
  })
  return [...sums].sort(([a], [b]) => ascending(a, b))
}

/** Rows of V_GL_MOVEMENT: totals per business date, branch, GL and currency. */
export function glMovements(state: EngineState): GlMovementRow[] {
  const sums = new Map<string, { debit: Minor; credit: Minor }>()
  visitLines(state, undefined, (line, journal) => {
    const key = [journal.businessDate, line.branch, line.gl, line.currency].join('/')
    const entry = sums.get(key) ?? { debit: 0n, credit: 0n }
    if (line.drCr === 'D') entry.debit += parseMoney(line.amount)
    else entry.credit += parseMoney(line.amount)
    sums.set(key, entry)
  })
  return [...sums].sort(([a], [b]) => ascending(a, b)).map(([key, { debit, credit }]) => glMovementRow(key, debit, credit))
}

export const chartOfAccounts = () => [...glAccounts.values()].map((gl) => ({
  code: gl.code, name: gl.name, class: gl.class, normalBalance: debitNormal(gl.class) ? 'D' as const : 'C' as const,
  centralised: gl.centralised, manual: gl.manual, control: gl.control === true,
}))

export interface ReportScope {
  readonly businessDate?: string
  readonly branch?: string
}

export function trialBalance(state: EngineState, scope: ReportScope = {}) {
  const businessDate = scope.businessDate ?? state.day.businessDate
  const totals = new Map<string, { debit: Minor; credit: Minor; closingDebit: Minor; closingCredit: Minor }>()
  const rows = sumsByGl(state, { from: businessDate, to: businessDate, branch: scope.branch }).map(([key, sums]) => {
    const [currency = '', gl = ''] = key.split('/')
    const definition = glAccounts.get(gl)
    if (!definition) throw new RangeError(`Unknown GL ${gl}`)
    const closing = sums.opening + sums.debit - sums.credit
    const closingDebit = closing > 0n ? closing : 0n
    const closingCredit = closing < 0n ? -closing : 0n
    const total = totals.get(currency) ?? { debit: 0n, credit: 0n, closingDebit: 0n, closingCredit: 0n }
    totals.set(currency, {
      debit: total.debit + sums.debit, credit: total.credit + sums.credit, closingDebit: total.closingDebit + closingDebit, closingCredit: total.closingCredit + closingCredit,
    })
    return {
      gl, name: definition.name, class: definition.class, currency, opening: formatMoney(sums.opening), debitTotal: formatMoney(sums.debit), creditTotal: formatMoney(sums.credit),
      closingDebit: formatMoney(closingDebit), closingCredit: formatMoney(closingCredit),
    }
  })
  const perCurrency = [...totals].sort(([a], [b]) => byCurrency(a, b)).map(([currency, total]) => ({
    currency, debitTotal: formatMoney(total.debit), creditTotal: formatMoney(total.credit), closingDebit: formatMoney(total.closingDebit),
    closingCredit: formatMoney(total.closingCredit), difference: formatMoney(total.closingDebit - total.closingCredit),
  }))
  return { businessDate, branch: scope.branch ?? null, balanced: perCurrency.every((total) => total.difference === '0.00'), rows, totals: perCurrency }
}

type GlLedgerLine = JournalLineRow & { readonly narrative: string | null; readonly balance: string }

export interface GlLedger {
  readonly gl: string
  readonly name: string
  readonly class: GlClass
  readonly branch: string | null
  readonly currency: string
  readonly from: string
  readonly to: string
  readonly opening: string
  readonly closing: string
  readonly totals: Totals
  readonly items: readonly GlLedgerLine[]
}

/** Movements of one GL account in posting order with a running balance, debit minus credit. */
export function glLedger(state: EngineState, gl: string, filter: { branch?: string; currency?: string; from?: string; to?: string } = {}): GlLedger | null {
  const definition = glAccounts.get(gl)
  if (!definition) return null
  const currency = filter.currency ?? BASE_CURRENCY
  const to = filter.to ?? state.day.businessDate
  const from = filter.from ?? to
  const totals = new TotalsCounter()
  const items: GlLedgerLine[] = []
  const isOwn = (line: JournalLine): boolean => line.gl === gl && line.currency === currency
  let opening = 0n
  visitLines(state, filter.branch, (line, journal) => {
    if (isOwn(line) && journal.businessDate < from) opening += signedAmount(line)
  })
  let balance = opening
  visitLines(state, filter.branch, (line, journal, position) => {
    if (!isOwn(line) || journal.businessDate < from || journal.businessDate > to) return
    balance += signedAmount(line)
    totals.add(line.drCr, parseMoney(line.amount))
    items.push({ ...journalLineRow(journal, line, position), narrative: journal.narrative, balance: formatMoney(balance) })
  })
  return {
    gl, name: definition.name, class: definition.class, branch: filter.branch ?? null, currency, from, to,
    opening: formatMoney(opening), closing: formatMoney(balance), totals: totals.value, items,
  }
}

export interface ReportRow {
  readonly gl: string
  readonly name: string
  readonly amount: string
}

interface Section {
  readonly rows: Record<GlClass, ReportRow[]>
  readonly total: Record<GlClass, Minor>
}

/** Non-zero GL balances per currency and class, positive in the normal balance of the class. */
function sections(sums: readonly [string, Sums][], balanceOf: (sums: Sums) => Minor): [string, Section][] {
  const found = new Map<string, Section>()
  for (const [key, entry] of sums) {
    const [currency = '', code = ''] = key.split('/')
    const gl = glAccounts.get(code)
    if (!gl) continue
    const section = found.get(currency) ?? {
      rows: { ASSET: [], LIABILITY: [], EQUITY: [], INCOME: [], EXPENSE: [] }, total: { ASSET: 0n, LIABILITY: 0n, EQUITY: 0n, INCOME: 0n, EXPENSE: 0n },
    }
    found.set(currency, section)
    const amount = debitNormal(gl.class) ? balanceOf(entry) : -balanceOf(entry)
    if (amount === 0n) continue
    section.rows[gl.class].push({ gl: code, name: gl.name, amount: formatMoney(amount) })
    section.total[gl.class] += amount
  }
  return [...found].sort(([a], [b]) => byCurrency(a, b))
}

/** One section per currency without translation. */
export function balanceSheet(state: EngineState, scope: ReportScope = {}) {
  const businessDate = scope.businessDate ?? state.day.businessDate
  const sums = sumsByGl(state, { from: businessDate, to: businessDate, branch: scope.branch })
  return {
    businessDate,
    branch: scope.branch ?? null,
    sections: sections(sums, (entry) => entry.opening + entry.debit - entry.credit).map(([currency, { rows, total }]) => {
      const currentResult = total.INCOME - total.EXPENSE
      const totalEquity = total.EQUITY + currentResult
      return {
        currency, assets: rows.ASSET, liabilities: rows.LIABILITY, equity: rows.EQUITY, currentResult: formatMoney(currentResult), totalAssets: formatMoney(total.ASSET),
        totalLiabilities: formatMoney(total.LIABILITY), totalEquity: formatMoney(totalEquity), difference: formatMoney(total.ASSET - total.LIABILITY - totalEquity),
      }
    }),
  }
}

/** Income and expense of a period. Year-end closing journals are left out. */
export function incomeStatement(state: EngineState, filter: { from?: string; to?: string; branch?: string } = {}) {
  const to = filter.to ?? state.day.businessDate
  const from = filter.from ?? `${to.slice(0, 4)}-01-01`
  const period = sections(sumsByGl(state, { from, to, branch: filter.branch, skip: 'YEC' }), (entry) => entry.debit - entry.credit)
  return {
    from,
    to,
    branch: filter.branch ?? null,
    sections: period.filter(([, { rows }]) => rows.INCOME.length + rows.EXPENSE.length > 0).map(([currency, { rows, total }]) => ({
      currency, income: rows.INCOME, expense: rows.EXPENSE, totalIncome: formatMoney(total.INCOME), totalExpense: formatMoney(total.EXPENSE),
      netResult: formatMoney(total.INCOME - total.EXPENSE),
    })),
  }
}
