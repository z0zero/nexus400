/** The work of each batch step. A step returns the number of records it handled, also when they led to no journal. */
import { accountByNo, accountsAscending, availableBalance, isTransactional, ledger, productOf } from '../accounts'
import { sealAudit } from '../audit'
import { HEAD_OFFICE, glAccounts, tierRate } from '../catalog'
import { daysBetween, nextBusinessDay } from '../calendar'
import type { CommandContext } from '../context'
import { type DraftLine, glBalances, onAccount, onGl, postJournal } from '../journal'
import { collectInstalment, collectionAmount } from '../loans'
import { type Minor, absolute, formatMoney, minimum, parseAccrual, parseMoney } from '../money'
import { leaveUnansweredOrdersInDoubt } from '../orders'
import { runReconciliation } from '../reconcile'
import { type AccrualUpdate, accrualOf, accrueBy, interestTax } from '../rules/interest'
import { depositAccrual, matureDeposit } from '../term-deposits'
import type { Account, BatchKind, Loan } from '../types'

export type StepWork = (context: CommandContext) => number

/** A period batch only looks at the business day, which was checked when the run was admitted. */
const precheckPeriod: StepWork = () => 1
const loansAscending = (context: CommandContext): Loan[] => Object.keys(context.state.loans).sort().map((key) => context.state.loans[key] as Loan)

function setDay(context: CommandContext, state: 'CLOSING' | 'CLOSED' | 'OPEN'): number {
  context.work.patch(context.state.day, { state })
  return 1
}

/** The open tills were checked when the run was admitted. */
const precheckEndOfDay: StepWork = (context) => {
  const unanswered = leaveUnansweredOrdersInDoubt(context)
  return setDay(context, 'CLOSING') + unanswered
}

const expireApprovals: StepWork = (context) => {
  const pending = Object.values(context.state.approvals).filter((approval) => approval.status === 'PENDING')
  for (const approval of pending) context.work.patch(approval, { status: 'EXPIRED', decidedAt: context.now() })
  return pending.length
}

const collectDueInstalments: StepWork = (context) => {
  const { state } = context
  let collected = 0
  for (const loan of loansAscending(context)) {
    for (const instalment of loan.instalments.filter((item) => item.status === 'DUE')) {
      const settlement = accountByNo(state, loan.settlementAccountNo)
      const blocked = settlement.status !== 'ACTIVE' || settlement.restriction === 'DEBIT' || settlement.restriction === 'ALL'
      // A later instalment is never paid before an earlier one.
      if (blocked || availableBalance(state, settlement) < collectionAmount(loan, instalment, state.day.businessDate).total) break
      collectInstalment(context, loan, instalment, settlement, HEAD_OFFICE)
      collected += 1
    }
  }
  return collected
}

/** Applies one accrual per account and business date, then posts one journal per branch and currency. */
function accrue(context: CommandContext, txnCode: string, expenseGl: string, accounts: readonly Account[], compute: (account: Account) => AccrualUpdate): number {
  const { state, work } = context
  const today = state.day.businessDate
  const deltas = new Map<string, Minor>()
  let count = 0
  for (const account of accounts) {
    if (account.accrualDate === today) continue
    const { delta, ...accrued } = compute(account)
    work.patch(account, { ...accrued, accrualDate: today })
    const key = `${account.branch}/${account.currency}`
    deltas.set(key, (deltas.get(key) ?? 0n) + delta)
    count += 1
  }
  for (const key of [...deltas.keys()].sort()) {
    const [branch = '', currency = ''] = key.split('/')
    const total = deltas.get(key) ?? 0n
    // A bank that opened before its seeded accruals takes interest back.
    const [debit, credit] = total < 0n ? ['2100', expenseGl] : [expenseGl, '2100']
    const amount = total < 0n ? -total : total
    postJournal(context, {
      txnCode, originBranch: HEAD_OFFICE,
      lines: [onGl(branch, debit, currency, 'D', amount), onGl(branch, credit, currency, 'C', amount)],
    })
  }
  return count
}

const accrueSavings: StepWork = (context) => {
  const today = context.state.day.businessDate
  const days = daysBetween(today, nextBusinessDay(today))
  const accounts = accountsAscending(context.state).filter((account) => isTransactional(account) && account.status !== 'CLOSED' && ledger(account) > 0n)
  return accrue(context, 'ACS', '5010', accounts, (account) => accrueBy(account, accrualOf(ledger(account), tierRate(productOf(account), ledger(account)), days)))
}

const accrueDeposits: StepWork = (context) => {
  const { state } = context
  const next = nextBusinessDay(state.day.businessDate)
  const active = Object.values(state.termDeposits).filter((deposit) => deposit.status === 'ACTIVE')
  const accounts = active.map((deposit) => accountByNo(state, deposit.accountNo)).sort((a, b) => (a.accountNo < b.accountNo ? -1 : 1))
  return accrue(context, 'ACT', '5020', accounts, (account) => {
    const deposit = state.termDeposits[account.accountNo]
    if (!deposit) throw new RangeError(`Term deposit ${account.accountNo} is missing`)
    return depositAccrual(account, deposit, next)
  })
}

const markIdleAccounts: StepWork = (context) => {
  const { state, work } = context
  let changed = 0
  for (const account of accountsAscending(state)) {
    if (!isTransactional(account) || (account.status !== 'ACTIVE' && account.status !== 'INACTIVE')) continue
    const { dormantAfterDays = Infinity, inactiveAfterDays = Infinity } = productOf(account)
    // The date of the last customer transaction is day 1.
    const dayNumber = daysBetween(account.lastCustomerTxnOn ?? account.openedOn, state.day.businessDate) + 1
    const status = dayNumber > dormantAfterDays ? 'DORMANT' : dayNumber > inactiveAfterDays ? 'INACTIVE' : account.status
    if (status === account.status) continue
    work.patch(account, { status })
    changed += 1
  }
  return changed
}

const snapshotGl = (kind: BatchKind): StepWork => (context) => {
  const { state, work } = context
  const balances = [...glBalances(state)].filter(([, balance]) => balance !== 0n).sort(([a], [b]) => (a < b ? -1 : 1))
  work.put(state.glSnapshots, `${state.day.businessDate}/${kind}`, Object.fromEntries(balances.map(([key, balance]) => [key, formatMoney(balance)])))
  return balances.length
}

const capitaliseInterest: StepWork = (context) => {
  const { state, work } = context
  const earning = accountsAscending(state).filter((account) => isTransactional(account) && account.status !== 'CLOSED' && parseAccrual(account.accruedInterest) !== 0n)
  for (const account of earning) {
    const { branch, currency } = account
    const gross = parseMoney(account.accruedPosted)
    const tax = interestTax(state, gross, currency, ledger(account))
    postJournal(context, {
      txnCode: 'INC', originBranch: HEAD_OFFICE,
      lines: [onGl(branch, '2100', currency, 'D', gross), onAccount(account, 'C', gross), onAccount(account, 'D', tax), onGl(branch, '2200', currency, 'C', tax)],
    })
    work.patch(account, { accruedInterest: '0.000000', accruedPosted: '0.00' })
  }
  return earning.length
}

const chargeMonthlyFee: StepWork = (context) => {
  const { state } = context
  const monthlyFee = (account: Account): Minor => parseMoney(productOf(account).monthlyFee ?? '0.00')
  const liable = accountsAscending(state).filter((account) => isTransactional(account) && account.status === 'ACTIVE' && monthlyFee(account) !== 0n)
  for (const account of liable) {
    const available = availableBalance(state, account)
    const charge = minimum(monthlyFee(account), available > 0n ? available : 0n)
    postJournal(context, {
      txnCode: 'FEE', originBranch: HEAD_OFFICE, lines: [onAccount(account, 'D', charge), onGl(account.branch, '4010', account.currency, 'C', charge)],
    })
  }
  return liable.length
}

/** Moves income and expense balances to retained earnings, one journal per branch and currency. */
const closeProfitAndLoss: StepWork = (context) => {
  const groups = new Map<string, { income: DraftLine[]; expense: DraftLine[]; net: Minor }>()
  let closed = 0
  for (const [key, balance] of [...glBalances(context.state)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [branch = '', gl = '', currency = ''] = key.split('/')
    const kind = glAccounts.get(gl)?.class
    if (balance === 0n || (kind !== 'INCOME' && kind !== 'EXPENSE')) continue
    const group = groups.get(`${branch}/${currency}`) ?? { income: [], expense: [], net: 0n }
    const line = onGl(branch, gl, currency, balance > 0n ? 'C' : 'D', absolute(balance))
    ;(kind === 'INCOME' ? group.income : group.expense).push(line)
    group.net += balance
    closed += 1
    groups.set(`${branch}/${currency}`, group)
  }
  for (const key of [...groups.keys()].sort()) {
    const [branch = '', currency = ''] = key.split('/')
    const group = groups.get(key)
    if (!group) continue
    postJournal(context, {
      txnCode: 'YEC', originBranch: HEAD_OFFICE,
      lines: [...group.income, ...group.expense, onGl(branch, '3020', currency, group.net > 0n ? 'D' : 'C', absolute(group.net))],
    })
  }
  return closed
}

const rollDate: StepWork = (context) => {
  const today = context.state.day.businessDate
  context.work.patch(context.state.day, { businessDate: nextBusinessDay(today), previousDate: today, state: 'OPENING' })
  return 1
}

const matureDeposits: StepWork = (context) => {
  const { state } = context
  const due = Object.values(state.termDeposits)
    .filter((deposit) => deposit.status === 'ACTIVE' && deposit.maturityDate <= state.day.businessDate)
    .sort((a, b) => (a.accountNo < b.accountNo ? -1 : 1))
  for (const deposit of due) matureDeposit(context, deposit)
  return due.length
}

const recogniseInstalments: StepWork = (context) => {
  const { state, work } = context
  const today = state.day.businessDate
  let count = 0
  for (const loan of loansAscending(context)) {
    if (loan.status !== 'ACTIVE') continue
    const { branch, currency } = accountByNo(state, loan.accountNo)
    const due = loan.instalments.filter((item) => item.status === 'SCHEDULED' && item.dueDate <= today)
    if (due.length === 0) continue
    for (const item of due) {
      const interest = parseMoney(item.interest)
      postJournal(context, {
        txnCode: 'LNI', originBranch: HEAD_OFFICE,
        lines: [onGl(branch, '1210', currency, 'D', interest), onGl(branch, '4020', currency, 'C', interest)],
      })
    }
    work.patch(loan, { instalments: loan.instalments.map((item) => (due.includes(item) ? { ...item, status: 'DUE', recognisedOn: today } : item)) })
    count += due.length
  }
  return count
}

/** A failed check opens an exception. It does not fail the step. */
const reconcile: StepWork = (context) => runReconciliation(context, 'BATCH').checks.length

/** Steps per batch kind in execution order. */
export const batchSteps: Readonly<Record<BatchKind, readonly (readonly [string, StepWork])[]>> = {
  EOD: [
    ['PRECHECK', precheckEndOfDay],
    ['EXPIRE_APPROVALS', expireApprovals],
    ['LOAN_AUTODEBIT', collectDueInstalments],
    ['SAVINGS_ACCRUAL', accrueSavings],
    ['TD_ACCRUAL', accrueDeposits],
    ['DORMANCY', markIdleAccounts],
    ['RECONCILE', reconcile],
    ['GL_SNAPSHOT', snapshotGl('EOD')],
    ['AUDIT_SEAL', (context) => sealAudit(context.state, context.work, context.now())],
    ['CLOSE_DAY', (context) => setDay(context, 'CLOSED')],
  ],
  EOM: [['PRECHECK', precheckPeriod], ['INTEREST_CAPITALISATION', capitaliseInterest], ['MONTHLY_FEE', chargeMonthlyFee], ['RECONCILE', reconcile], ['GL_SNAPSHOT', snapshotGl('EOM')]],
  EOY: [['PRECHECK', precheckPeriod], ['PL_CLOSE', closeProfitAndLoss], ['RECONCILE', reconcile], ['GL_SNAPSHOT', snapshotGl('EOY')]],
  SOD: [['PRECHECK', precheckPeriod], ['ROLL_DATE', rollDate], ['TD_MATURITY', matureDeposits], ['LOAN_DUE', recogniseInstalments], ['OPEN_DAY', (context) => setDay(context, 'OPEN')]],
}
