/** Operational reports and the overview. Balances come from journal lines or their subledgers. */
import { productOf } from '../accounts'
import { nextBatch } from '../batch/run'
import { BASE_CURRENCY, branches } from '../catalog'
import { daysBetween, isLastBusinessDayOfMonth, isLastBusinessDayOfYear, nextBusinessDay } from '../calendar'
import { journalAmount, signed } from '../journal'
import { type Minor, formatMoney, parseMoney, sum } from '../money'
import type { EngineState, Journal } from '../types'
import { type ReportScope, byCurrency } from './ledger'
import { journalRow } from './rows'

const DEPOSIT_GLS: ReadonlySet<string> = new Set(['2010', '2020', '2030'])
const LAST_JOURNALS = 5
const MATURITY_BUCKETS = [['UP_TO_7', 7], ['FROM_8_TO_30', 30], ['FROM_31_TO_90', 90], ['FROM_91_TO_180', 180], ['OVER_180', Infinity]] as const
const OVERDUE_BUCKETS = [['CURRENT', 0], ['FROM_1_TO_30', 30], ['FROM_31_TO_60', 60], ['FROM_61_TO_90', 90], ['OVER_90', Infinity]] as const

const inBranch = (wanted: string | undefined, actual: string | null): boolean => wanted === undefined || wanted === actual

export function businessDayOutlook(state: EngineState) {
  const { businessDate, state: dayState, previousDate } = state.day
  return {
    businessDate, state: dayState, previousBusinessDate: previousDate, nextBusinessDate: nextBusinessDay(businessDate),
    isMonthEnd: isLastBusinessDayOfMonth(businessDate), isYearEnd: isLastBusinessDayOfYear(businessDate), requiredBatch: nextBatch(state),
  }
}

/** Vault GL 1010 and teller GL 1020 per branch and currency at the end of a business date. */
export function branchCash(state: EngineState, scope: ReportScope = {}) {
  const businessDate = scope.businessDate ?? state.day.businessDate
  const cash = new Map<string, { vault: Minor; tellers: Minor }>()
  const totals = new Map<string, Minor>()
  for (const journal of state.journals) {
    if (journal.businessDate > businessDate) continue
    for (const line of journal.lines) {
      if ((line.gl !== '1010' && line.gl !== '1020') || !inBranch(scope.branch, line.branch)) continue
      const key = `${line.branch}/${line.currency}`
      const entry = cash.get(key) ?? { vault: 0n, tellers: 0n }
      const amount = signed(line, parseMoney(line.amount))
      if (line.gl === '1010') entry.vault += amount
      else entry.tellers += amount
      cash.set(key, entry)
      totals.set(line.currency, (totals.get(line.currency) ?? 0n) + amount)
    }
  }
  const rows = [...cash].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, { vault, tellers }]) => {
    const [branch = '', currency = ''] = key.split('/')
    const openTills = Object.values(state.tills).filter((till) => till.branch === branch && till.currency === currency && till.businessDate === businessDate && till.status === 'OPEN').length
    return { branch, branchName: branches.get(branch)?.name ?? '', currency, vault: formatMoney(vault), tellers: formatMoney(tellers), total: formatMoney(vault + tellers), openTills }
  })
  return { businessDate, rows, totals: [...totals].sort(([a], [b]) => byCurrency(a, b)).map(([currency, amount]) => ({ currency, amount: formatMoney(amount) })) }
}

/** Active term deposits by calendar days to maturity. */
export function depositMaturity(state: EngineState, scope: { branch?: string } = {}) {
  const { businessDate } = state.day
  const buckets = MATURITY_BUCKETS.map(([bucket, limit]) => ({ bucket, limit, count: 0, principal: 0n, accrued: 0n }))
  for (const deposit of Object.values(state.termDeposits)) {
    const account = state.accounts[deposit.accountNo]
    if (!account || deposit.status !== 'ACTIVE' || !inBranch(scope.branch, account.branch)) continue
    const bucket = buckets.find(({ limit }) => daysBetween(businessDate, deposit.maturityDate) <= limit)
    if (!bucket) continue
    bucket.count += 1
    bucket.principal += parseMoney(account.ledgerBalance)
    bucket.accrued += parseMoney(account.accruedPosted)
  }
  return {
    businessDate,
    branch: scope.branch ?? null,
    buckets: buckets.map(({ bucket, count, principal, accrued }) => ({ bucket, count, principal: formatMoney(principal), accruedPosted: formatMoney(accrued) })),
    totalCount: buckets.reduce((total, { count }) => total + count, 0),
    totalPrincipal: formatMoney(sum(buckets.map(({ principal }) => principal))),
  }
}

/** Active loans by calendar days since the oldest unpaid due date. */
export function loanPortfolio(state: EngineState, scope: { branch?: string } = {}) {
  const { businessDate } = state.day
  const buckets = OVERDUE_BUCKETS.map(([bucket, limit]) => ({ bucket, limit, count: 0, outstanding: 0n, due: 0n }))
  const perBranch = new Map<string, { count: number; outstanding: Minor }>()
  for (const loan of Object.values(state.loans)) {
    const account = state.accounts[loan.accountNo]
    if (!account || loan.status !== 'ACTIVE' || !inBranch(scope.branch, account.branch)) continue
    const due = loan.instalments.filter((item) => item.status === 'DUE')
    const overdue = due[0] ? daysBetween(due[0].dueDate, businessDate) : 0
    const bucket = buckets.find(({ limit }) => overdue <= limit)
    if (!bucket) continue
    const outstanding = parseMoney(account.ledgerBalance)
    bucket.count += 1
    bucket.outstanding += outstanding
    for (const item of due) bucket.due += parseMoney(item.principal) + parseMoney(item.interest)
    const branch = perBranch.get(account.branch) ?? { count: 0, outstanding: 0n }
    perBranch.set(account.branch, { count: branch.count + 1, outstanding: branch.outstanding + outstanding })
  }
  return {
    businessDate,
    branch: scope.branch ?? null,
    buckets: buckets.map(({ bucket, count, outstanding, due }) => ({ bucket, count, outstanding: formatMoney(outstanding), dueAmount: formatMoney(due) })),
    branches: [...perBranch].sort(([a], [b]) => (a < b ? -1 : 1)).map(([branch, { count, outstanding }]) => ({ branch, count, outstanding: formatMoney(outstanding) })),
    totalCount: buckets.reduce((total, { count }) => total + count, 0),
    totalOutstanding: formatMoney(sum(buckets.map(({ outstanding }) => outstanding))),
  }
}

function volume(journals: readonly Journal[]) {
  const values = new Map<string, Minor>()
  for (const journal of journals) {
    const { amount, currency } = journalAmount(journal)
    values.set(currency, (values.get(currency) ?? 0n) + amount)
  }
  return { journalCount: journals.length, values: [...values].sort(([a], [b]) => byCurrency(a, b)).map(([currency, amount]) => ({ currency, amount: formatMoney(amount) })) }
}

function groupBy(journals: readonly Journal[], key: (journal: Journal) => string): [string, Journal[]][] {
  const groups = new Map<string, Journal[]>()
  for (const journal of journals) {
    const group = groups.get(key(journal))
    if (group) group.push(journal)
    else groups.set(key(journal), [journal])
  }
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1))
}

/** opening + creditTotal - debitTotal = ledgerBalance, over the savings, giro and term deposit GLs. */
function depositsByCurrency(state: EngineState, branch: string | undefined) {
  const today = state.day.businessDate
  const totals = new Map<string, { opening: Minor; credit: Minor; debit: Minor; accounts: number }>()
  const entryFor = (currency: string) => {
    const entry = totals.get(currency) ?? { opening: 0n, credit: 0n, debit: 0n, accounts: 0 }
    totals.set(currency, entry)
    return entry
  }
  for (const journal of state.journals) {
    for (const line of journal.lines) {
      if (!DEPOSIT_GLS.has(line.gl) || !inBranch(branch, line.branch)) continue
      const entry = entryFor(line.currency)
      const amount = parseMoney(line.amount)
      if (journal.businessDate !== today) entry.opening += line.drCr === 'C' ? amount : -amount
      else if (line.drCr === 'C') entry.credit += amount
      else entry.debit += amount
    }
  }
  for (const account of Object.values(state.accounts)) {
    if (productOf(account).kind !== 'LOAN' && account.status !== 'CLOSED' && inBranch(branch, account.branch)) entryFor(account.currency).accounts += 1
  }
  return [...totals].sort(([a], [b]) => byCurrency(a, b)).map(([currency, { opening, credit, debit, accounts }]) => ({
    currency, accountCount: accounts, opening: formatMoney(opening), creditTotal: formatMoney(credit), debitTotal: formatMoney(debit), ledgerBalance: formatMoney(opening + credit - debit),
  }))
}

function loansOutstanding(state: EngineState, branch: string | undefined): Minor {
  let total = 0n
  for (const journal of state.journals) {
    for (const line of journal.lines) {
      if (line.gl === '1200' && line.currency === BASE_CURRENCY && inBranch(branch, line.branch)) total += signed(line, parseMoney(line.amount))
    }
  }
  return total
}

/** Key figures computed from the ledger on every call. Nothing here is a stored or invented number. */
export function overview(state: EngineState, scope: { branch?: string; days?: number } = {}) {
  const { branch, days = 10 } = scope
  const inScope = state.journals.filter((journal) => inBranch(branch, journal.originBranch))
  const today = inScope.filter((journal) => journal.businessDate === state.day.businessDate)
  return {
    businessDate: state.day.businessDate,
    branch: branch ?? null,
    depositsByCurrency: depositsByCurrency(state, branch),
    loansOutstandingIdr: formatMoney(loansOutstanding(state, branch)),
    today: {
      ...volume(today),
      byChannel: groupBy(today, (journal) => journal.channel).map(([channel, group]) => ({ channel, ...volume(group) })),
      byTxnCode: groupBy(today, (journal) => journal.txnCode).map(([txnCode, group]) => ({ txnCode, ...volume(group) })),
    },
    pendingApprovals: Object.values(state.approvals).filter((item) => item.status === 'PENDING' && inBranch(branch, item.originBranch)).length,
    openExceptions: Object.values(state.exceptions).filter((item) => item.status === 'OPEN' && inBranch(branch, item.branch)).length,
    lastJournals: inScope.slice(-LAST_JOURNALS).reverse().map((journal) => journalRow(state, journal)),
    dailyVolume: groupBy(inScope, (journal) => journal.businessDate).slice(-days).map(([businessDate, group]) => ({ businessDate, ...volume(group) })),
  }
}
