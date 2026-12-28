import catalogue from '@contracts/catalog/products.json'
import type { Account, Schemas } from '@/data/contract'
import type { TextRef } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { loans } from '@/i18n/loans.id'
import { addMonths, daysBetween } from '@/lib/dates'
import { divideHalfUp, pow10, toMoney, toScaled } from '@/lib/exact'
import { add, compare, formatMoneyWithSymbol, subtract, type Decimal } from '@/lib/money'
import { accountProblem, amountOf, amountProblem, messageOf, problemsOf, type Problem } from '@/ui/posting/checks'
import { completeJournal, onAccount, onGl, type PostingLine } from '@/ui/posting/lines'

/** Loan rules of SPEC sections 3 and 7. The page shows with them what the engine will post, and a test compares both. */

export type Loan = Schemas['Loan']
export type LoanDetail = Schemas['LoanDetail']
export type Instalment = Schemas['LoanInstalment']
export type PayoffQuote = Schemas['PayoffQuote']

const product = catalogue.products.find(({ kind }) => kind === 'LOAN')!
export const TERMS = {
  productCode: product.code,
  currency: 'IDR' as const,
  minPrincipal: product.minPrincipal!,
  maxPrincipal: product.maxPrincipal!,
  minTermMonths: product.minTermMonths!,
  maxTermMonths: product.maxTermMonths!,
  rate: product.rate!,
  penaltyRate: product.penaltyRate!,
  provisionFeeRate: product.provisionFeeRate!,
}

const ONE = pow10(12)

export interface PlannedInstalment {
  number: number
  dueDate: string
  principal: Decimal
  interest: Decimal
  total: Decimal
  /** Principal still owed after this instalment. */
  balance: Decimal
}

export interface Plan {
  payment: Decimal
  instalments: readonly PlannedInstalment[]
  totalInterest: Decimal
  fee: Decimal
}

/** round(principal * rate * days / 36500) */
const interestFor = (principal: Decimal, rate: Decimal, days: number): Decimal => toMoney(toScaled(principal, 2) * toScaled(rate, 6) * BigInt(Math.max(days, 0)), 36500n * pow10(8), TERMS.currency)

function annuity(principal: bigint, monthly: bigint, months: number): Decimal {
  if (monthly === 0n) return toMoney(principal, BigInt(months) * 100n, TERMS.currency)
  let factor = ONE
  for (let month = 0; month < months; month += 1) factor = divideHalfUp(factor * (ONE + monthly), ONE)
  const product6 = divideHalfUp(principal * monthly * factor, pow10(2 + 12 + 12 - 6))
  return toMoney(product6 * pow10(6), factor - ONE, TERMS.currency)
}

/** The whole repayment plan. The last instalment takes what rounding left over. */
export function planOf({ principal, rate, termMonths, startDate }: Pick<Loan, 'principal' | 'rate' | 'termMonths' | 'startDate'>): Plan {
  const monthly = divideHalfUp(toScaled(rate, 6) * pow10(6), 1200n)
  const payment = annuity(toScaled(principal, 2), monthly, termMonths)
  const instalments: PlannedInstalment[] = []
  let balance = principal
  for (let number = 1; number <= termMonths; number += 1) {
    const interest = toMoney(toScaled(balance, 2) * monthly, pow10(14), TERMS.currency)
    const share = number === termMonths ? balance : subtract(payment, interest)
    balance = subtract(balance, share)
    instalments.push({ number, dueDate: addMonths(startDate, number), principal: share, interest, total: add(share, interest), balance })
  }
  return {
    payment,
    instalments,
    totalInterest: add(...instalments.map(({ interest }) => interest)),
    fee: toMoney(toScaled(principal, 2) * toScaled(TERMS.provisionFeeRate, 6), pow10(10), TERMS.currency),
  }
}

/** The first instalment that has not fallen due. Every earlier one was recognised at start of day. */
export const nextInstalment = (loan: Loan, businessDate: string): PlannedInstalment | undefined =>
  loan.status === 'ACTIVE' ? planOf(loan).instalments.find(({ dueDate }) => dueDate > businessDate) : undefined

export interface Collection {
  number: number
  dueDate: string
  days: number
  principal: Decimal
  interest: Decimal
  penalty: Decimal
  total: Decimal
}

/** What the instalment costs today. The penalty runs from the day it was recognised as due. */
export function collectionOf({ number, dueDate, principal, interest, recognisedOn }: Instalment, penaltyRate: Decimal, businessDate: string): Collection {
  const days = recognisedOn ? Math.max(daysBetween(recognisedOn, businessDate), 0) : 0
  const penalty = interestFor(add(principal, interest), penaltyRate, days)
  return { number, dueDate, days, principal, interest, penalty, total: add(principal, interest, penalty) }
}

export const dueInstalments = (loan: Pick<LoanDetail, 'instalments' | 'penaltyRate'>, businessDate: string): Collection[] =>
  loan.instalments.filter(({ status }) => status === 'DUE').map((instalment) => collectionOf(instalment, loan.penaltyRate, businessDate))

/** How the accrued interest of a payoff comes about: principal not yet due, and the days since the last due date. */
export function accrualBasis({ instalments, startDate }: LoanDetail, businessDate: string): { principal: Decimal; days: number; from: string } {
  const scheduled = instalments.filter(({ status }) => status === 'SCHEDULED')
  const from = instalments.findLast(({ status }) => status !== 'SCHEDULED')?.dueDate ?? startDate
  return { principal: add(...scheduled.map(({ principal }) => principal)), days: Math.max(daysBetween(from, businessDate), 0), from }
}

/** The loan account carries no lines of its own until the journal is posted, so its number is enough here. */
const onLoan = ({ accountNo, branch, customerName }: LoanDetail, amount: Decimal): PostingLine => ({ ...onGl(branch, '1200', 'C', amount), account: { accountNo, customerName } })

/** LND. The loan account gets its number when the request is approved. */
export const disbursementLines = (settlement: Account, principal: Decimal, fee: Decimal): readonly PostingLine[] =>
  completeJournal([{ ...onGl(settlement.branch, '1200', 'D', principal), opens: true }, onAccount(settlement, 'C', principal), onAccount(settlement, 'D', fee), onGl(settlement.branch, '4010', 'C', fee)])

/** LNR */
export const repaymentLines = (from: Account, loan: LoanDetail, due: Collection): readonly PostingLine[] =>
  completeJournal([onAccount(from, 'D', due.total), onGl(loan.branch, '1210', 'C', due.interest), onLoan(loan, due.principal), onGl(loan.branch, '4030', 'C', due.penalty)])

/** LNO */
export const payoffLines = (from: Account, loan: LoanDetail, quote: PayoffQuote): readonly PostingLine[] =>
  completeJournal([
    onAccount(from, 'D', quote.total),
    onLoan(loan, quote.principal),
    onGl(loan.branch, '1210', 'C', quote.interestDue),
    onGl(loan.branch, '4020', 'C', quote.accruedInterest),
    onGl(loan.branch, '4030', 'C', quote.penalty),
  ])

export interface Application {
  settlement: string
  principal: string
  term: string
}

export type ApplicationField = keyof Application
export const EMPTY_APPLICATION: Application = { settlement: '', principal: '', term: '12' }

export const termOf = (text: string): number | undefined => {
  const months = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0
  return months >= TERMS.minTermMonths && months <= TERMS.maxTermMonths ? months : undefined
}

/** The principal, if it is an amount the product allows. */
export function principalOf(text: string): Decimal | undefined {
  const amount = amountOf(text, TERMS.currency)
  return amount && compare(amount, TERMS.minPrincipal) >= 0 && compare(amount, TERMS.maxPrincipal) <= 0 ? amount : undefined
}

/** The loan is paid out to this account and collected from it, so neither side may be stopped. */
function settlementProblem(text: string, account: Account | undefined, branch: string | undefined): TextRef | undefined {
  if (!text.trim()) return loans.ref('error.settlement.empty')
  const problem = accountProblem(text, account, 'CREDIT')
  if (problem) return problem
  if (account?.restriction === 'DEBIT') return errorText('ACCOUNT_RESTRICTED')
  return branch && account?.branch !== branch ? errorText('BRANCH_SCOPE') : undefined
}

const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, TERMS.currency)

/** Checks that can be explained at a field. The engine repeats them and has the last word. */
export const checkApplication = (draft: Application, settlement: Account | undefined, branch: string | undefined): readonly Problem<ApplicationField>[] =>
  problemsOf<ApplicationField>([
    ['settlement', settlementProblem(draft.settlement, settlement, branch)],
    ['principal', amountProblem(draft.principal, TERMS.currency) ?? (principalOf(draft.principal) ? undefined : messageOf(loans, 'error.principal', { min: rp(TERMS.minPrincipal), max: rp(TERMS.maxPrincipal) }))],
    ['term', termOf(draft.term) === undefined ? messageOf(loans, 'error.term', { min: TERMS.minTermMonths, max: TERMS.maxTermMonths }) : undefined],
  ])

/** Why this account cannot pay the amount, if it cannot. The amount is fixed, so the way out is another account. */
export function sourceProblem(text: string, account: Account | undefined, amount: Decimal): TextRef | undefined {
  if (!text.trim()) return loans.ref('error.source.empty')
  const problem = accountProblem(text, account, 'DEBIT')
  if (problem) return problem
  return account && compare(account.availableBalance, amount) < 0 ? messageOf(loans, 'error.funds', { amount: rp(account.availableBalance) }) : undefined
}
