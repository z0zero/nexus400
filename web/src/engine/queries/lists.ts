/** Filtered lists and single records over the view rows. Order follows the REST contract. */
import { currencies } from '../catalog'
import { formatMoney } from '../money'
import { payoffQuote } from '../rules/loans'
import { recordOf } from '../state'
import { maturityProjection } from '../term-deposits'
import type { CommandResult, CommandStatus, EngineState } from '../types'
import {
  type AccountRow, type CustomerRow, type FxRateRow, type GlSnapshotRow, accountRow, approvalRow, auditRow, auditSealRow, batchRunRow, batchStepRow, billerRow, businessDayRow, customerRow,
  exceptionRow, fxRateRow, glSnapshotRow, holdRow, loanInstalmentRow, loanRow, merchantRow, parameterRow, paymentOrderRow, reconCheckRow, reconRunRow, requestRow, riskFlagRow, suspenseRow,
  termDepositRow, tillRow, userRow, virtualAccountRow,
} from './rows'

const ascending = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

function sortedValues<T>(items: Readonly<Record<string, T>>): T[] {
  return Object.keys(items).sort().map((key) => items[key] as T)
}

/** Items are stored in creation order, so the reverse is newest first. */
function newestFirst<T>(items: Readonly<Record<string, T>> | readonly T[]): T[] {
  return Object.values(items).reverse()
}

const matches = (wanted: string | undefined, actual: string): boolean => wanted === undefined || wanted === actual
const contains = (text: string, part: string): boolean => text.toLowerCase().includes(part.toLowerCase())

export const users = (state: EngineState) => sortedValues(state.users).map(userRow)
export const businessDay = businessDayRow

function accountCounts(state: EngineState): Map<string, number> {
  const counts = new Map<string, number>()
  for (const account of Object.values(state.accounts)) counts.set(account.cifNo, (counts.get(account.cifNo) ?? 0) + 1)
  return counts
}

export function customers(state: EngineState, filter: { query?: string; branch?: string; risk?: string } = {}): CustomerRow[] {
  const counts = accountCounts(state)
  const query = filter.query?.trim() ?? ''
  return sortedValues(state.customers)
    .filter((item) => matches(filter.branch, item.branch) && matches(filter.risk, item.riskRating) && (query === '' || item.cifNo.startsWith(query) || contains(item.name, query)))
    .map((item) => customerRow(item, counts.get(item.cifNo) ?? 0))
}

export function customer(state: EngineState, cifNo: string): CustomerRow | null {
  const found = recordOf(state.customers, cifNo)
  return found ? customerRow(found, accountCounts(state).get(cifNo) ?? 0) : null
}

export interface AccountFilter {
  readonly query?: string
  readonly cifNo?: string
  readonly branch?: string
  readonly product?: string
  readonly kind?: string
  readonly status?: string
}

export function accounts(state: EngineState, filter: AccountFilter = {}): AccountRow[] {
  const query = filter.query?.trim() ?? ''
  // Displayed numbers carry dashes, so 001-400-000001 finds the same account.
  const number = query.replaceAll('-', '')
  return sortedValues(state.accounts)
    .filter((item) => matches(filter.cifNo, item.cifNo) && matches(filter.branch, item.branch) && matches(filter.product, item.productCode) && matches(filter.status, item.status))
    .filter((item) => query === '' || (number !== '' && (item.accountNo.startsWith(number) || item.cifNo.startsWith(number))) || contains(state.customers[item.cifNo]?.name ?? '', query))
    .map((item) => accountRow(state, item))
    .filter((row) => matches(filter.kind, row.product_kind))
}

export function account(state: EngineState, accountNo: string): AccountRow | null {
  const found = recordOf(state.accounts, accountNo)
  return found ? accountRow(state, found) : null
}

export const holds = (state: EngineState, filter: { accountNo?: string; status?: string } = {}) =>
  newestFirst(state.holds).filter((item) => matches(filter.accountNo, item.accountNo) && matches(filter.status, item.status)).map(holdRow)

export const approvals = (state: EngineState, filter: { status?: string; maker?: string; branch?: string } = {}) =>
  newestFirst(state.approvals)
    .filter((item) => matches(filter.status, item.status) && matches(filter.maker, item.maker) && matches(filter.branch, item.originBranch))
    .map(approvalRow)

export function approval(state: EngineState, approvalId: string) {
  const found = recordOf(state.approvals, approvalId)
  return found ? approvalRow(found) : null
}

export const requests = (state: EngineState) => Object.entries(state.requests).map(([key, stored]) => requestRow(key, stored))

/** The stored result for the user who submitted it, marked as replayed. Null for anyone else. */
export function requestResult(state: EngineState, requestKey: string, userId: string): CommandResult | null {
  const stored = recordOf(state.requests, requestKey)
  return stored && stored.userId === userId ? { ...stored.result, replayed: true } : null
}

export const tills = (state: EngineState, filter: { businessDate?: string; userId?: string; status?: string } = {}) =>
  Object.values(state.tills)
    .filter((item) => matches(filter.businessDate, item.businessDate) && matches(filter.userId, item.userId) && matches(filter.status, item.status))
    .sort((a, b) => ascending(a.branch + a.userId, b.branch + b.userId))
    .map(tillRow)

export const termDeposits = (state: EngineState, filter: { status?: string } = {}) =>
  Object.values(state.termDeposits)
    .filter((item) => matches(filter.status, item.status))
    .sort((a, b) => ascending(a.maturityDate + a.accountNo, b.maturityDate + b.accountNo))
    .map((item) => termDepositRow(state, item))

export function termDeposit(state: EngineState, accountNo: string) {
  const found = recordOf(state.termDeposits, accountNo)
  if (!found) return null
  const { gross, tax, net } = maturityProjection(state, found)
  return {
    deposit: termDepositRow(state, found),
    accruedInterest: state.accounts[accountNo]?.accruedInterest ?? '0.000000',
    projection: found.status === 'ACTIVE' ? { grossInterest: formatMoney(gross), tax: formatMoney(tax), netInterest: formatMoney(net) } : null,
  }
}

export const loans = (state: EngineState, filter: { status?: string } = {}) =>
  sortedValues(state.loans).filter((item) => matches(filter.status, item.status)).map((item) => loanRow(state, item))

export function loan(state: EngineState, accountNo: string) {
  const found = recordOf(state.loans, accountNo)
  const booked = state.accounts[accountNo]
  if (!found || !booked) return null
  const { businessDate } = state.day
  const quote = payoffQuote(found, booked, businessDate)
  return {
    loan: loanRow(state, found),
    instalments: found.instalments.map((item) => loanInstalmentRow(accountNo, item)),
    payoffQuote: found.status !== 'ACTIVE' ? null : {
      businessDate, principal: formatMoney(quote.principal), interestDue: formatMoney(quote.interestDue), accruedInterest: formatMoney(quote.accruedInterest),
      penalty: formatMoney(quote.penalty), total: formatMoney(quote.total),
    },
  }
}

export const paymentOrders = (state: EngineState, filter: { status?: string } = {}) =>
  newestFirst(state.orders).filter((item) => matches(filter.status, item.status)).map(paymentOrderRow)
export const virtualAccounts = (state: EngineState, filter: { status?: string } = {}) =>
  sortedValues(state.virtualAccounts).filter((item) => matches(filter.status, item.status)).map((item) => virtualAccountRow(state, item))
export const billers = (state: EngineState) => sortedValues(state.billers).map(billerRow)
export const merchants = (state: EngineState) => sortedValues(state.merchants).map(merchantRow)
export const suspenseItems = (state: EngineState, filter: { status?: string } = {}) =>
  newestFirst(state.suspense).filter((item) => matches(filter.status, item.status)).map(suspenseRow)

/** Latest rate per currency dated on or before the date. */
export function fxRates(state: EngineState, date = state.day.businessDate): FxRateRow[] {
  return [...currencies.keys()].sort().flatMap((currency) => {
    const known = state.fxRates.filter((rate) => rate.currency === currency && rate.rateDate <= date).sort((a, b) => ascending(b.rateDate, a.rateDate))
    return known[0] ? [fxRateRow(known[0])] : []
  })
}

/** Every stored rate, newest date first and then by currency. */
export const fxRateHistory = (state: EngineState, filter: { currency?: string; from?: string; to?: string } = {}): FxRateRow[] =>
  state.fxRates
    .filter((rate) => matches(filter.currency, rate.currency) && (filter.from === undefined || rate.rateDate >= filter.from) && (filter.to === undefined || rate.rateDate <= filter.to))
    .sort((a, b) => ascending(b.rateDate, a.rateDate) || ascending(a.currency, b.currency))
    .map(fxRateRow)

/** Balances stored by the period batches: newest date first, then by batch kind, branch, GL and currency. */
export function glSnapshots(state: EngineState, filter: { businessDate?: string; kind?: string; branch?: string; gl?: string; currency?: string } = {}): GlSnapshotRow[] {
  return Object.entries(state.glSnapshots)
    .flatMap(([snapshot, balances]) => {
      const [businessDate = '', kind = ''] = snapshot.split('/')
      return Object.entries(balances).map(([key, balance]) => glSnapshotRow(businessDate, kind, key, balance))
    })
    .filter((row) => matches(filter.businessDate, row.business_date) && matches(filter.kind, row.batch_kind)
      && matches(filter.branch, row.branch_code) && matches(filter.gl, row.gl_code) && matches(filter.currency, row.currency))
    .sort((a, b) => ascending(b.business_date, a.business_date) || ascending(a.batch_kind, b.batch_kind) || ascending(a.branch_code, b.branch_code)
      || ascending(a.gl_code, b.gl_code) || ascending(a.currency, b.currency))
}

export const batchRuns = (state: EngineState) => newestFirst(state.batchRuns).map(batchRunRow)

export function batchRun(state: EngineState, runId: string) {
  const found = recordOf(state.batchRuns, runId)
  return found ? { run: batchRunRow(found), steps: found.steps.map((step) => batchStepRow(runId, step)) } : null
}

export const reconRuns = (state: EngineState) =>
  newestFirst(state.reconRuns).map((run) => ({ run: reconRunRow(run), checks: run.checks.map((check, position) => reconCheckRow(run.reconId, check, position)) }))

export const exceptions = (state: EngineState, filter: { status?: string } = {}) =>
  newestFirst(state.exceptions).filter((item) => matches(filter.status, item.status)).map(exceptionRow)
export const riskFlags = (state: EngineState, filter: { status?: string } = {}) =>
  newestFirst(state.riskFlags).filter((item) => matches(filter.status, item.status)).map(riskFlagRow)

export interface AuditFilter {
  readonly from?: string
  readonly to?: string
  readonly user?: string
  readonly operation?: string
  readonly outcome?: CommandStatus
}

export const auditRecords = (state: EngineState, filter: AuditFilter = {}) =>
  newestFirst(state.audit)
    .filter((item) => (filter.from === undefined || item.businessDate >= filter.from) && (filter.to === undefined || item.businessDate <= filter.to))
    .filter((item) => matches(filter.user, item.userId) && matches(filter.operation, item.operation) && matches(filter.outcome, item.outcome))
    .map(auditRow)

export const auditSeals = (state: EngineState) => newestFirst(state.seals).map(auditSealRow)
export const parameters = (state: EngineState) => sortedValues(state.parameters).map(parameterRow)
