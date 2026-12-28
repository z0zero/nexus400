import catalogue from '@contracts/catalog/products.json'
import type { Account, Schemas } from '@/data/contract'
import type { DraftLine } from '@/data/posting'
import { fill, type TextRef, type Values } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { loans } from '@/i18n/loans.id'
import { common } from '@/i18n/common.id'
import { addMonths, daysBetween } from '@/lib/dates'
import { divideHalfUp, pow10, toMoney, toScaled } from '@/lib/exact'
import { add, compare, formatMoneyWithSymbol, isZero, parseAmount, subtract, type Decimal } from '@/lib/money'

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

type Side = Pick<Account, 'accountNo' | 'branch' | 'controlGl'>
const onAccount = ({ accountNo, branch, controlGl }: Side, drCr: 'D' | 'C', amount: Decimal): DraftLine => ({ branch, gl: controlGl, accountNo, currency: TERMS.currency, drCr, amount })
const onGl = (branch: string, gl: string, drCr: 'D' | 'C', amount: Decimal): DraftLine => ({ branch, gl, currency: TERMS.currency, drCr, amount })
const onLoan = ({ accountNo, branch }: Pick<Loan, 'accountNo' | 'branch'>, amount: Decimal): DraftLine => ({ ...onGl(branch, '1200', 'C', amount), accountNo })

/** LND. The loan account gets its number when the request is approved. */
export const disbursementLines = (settlement: Side, principal: Decimal, fee: Decimal): DraftLine[] => [
  onGl(settlement.branch, '1200', 'D', principal),
  onAccount(settlement, 'C', principal),
  onAccount(settlement, 'D', fee),
  onGl(settlement.branch, '4010', 'C', fee),
]

/** LNR */
export const repaymentLines = (from: Side, loan: Loan, due: Collection): DraftLine[] => [
  onAccount(from, 'D', due.total),
  onGl(loan.branch, '1210', 'C', due.interest),
  onLoan(loan, due.principal),
  onGl(loan.branch, '4030', 'C', due.penalty),
]

/** LNO */
export const payoffLines = (from: Side, loan: Loan, quote: PayoffQuote): DraftLine[] => [
  onAccount(from, 'D', quote.total),
  onLoan(loan, quote.principal),
  onGl(loan.branch, '1210', 'C', quote.interestDue),
  onGl(loan.branch, '4020', 'C', quote.accruedInterest),
  onGl(loan.branch, '4030', 'C', quote.penalty),
]

export interface Application {
  settlement: string
  principal: string
  term: string
}

export type ApplicationField = keyof Application
export const EMPTY_APPLICATION: Application = { settlement: '', principal: '', term: '12' }

export interface Problem<Field extends string> {
  field: Field
  text: TextRef
}

type Key = Parameters<typeof loans.ref>[0]
const message = (key: Key, values?: Values): TextRef => {
  const { en, id } = loans.ref(key)
  return { en: fill(en, values), id: fill(id, values) }
}

export const termOf = (text: string): number | undefined => {
  const months = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0
  return months >= TERMS.minTermMonths && months <= TERMS.maxTermMonths ? months : undefined
}

/** The principal, if it is an amount the product allows. */
export function principalOf(text: string): Decimal | undefined {
  const parsed = parseAmount(text, TERMS.currency)
  return parsed.ok && compare(parsed.value, TERMS.minPrincipal) >= 0 && compare(parsed.value, TERMS.maxPrincipal) <= 0 ? parsed.value : undefined
}

function settlementProblem(text: string, account: Account | undefined, branch: string | undefined): TextRef | undefined {
  if (!text.trim()) return message('error.settlement.empty')
  if (!account || (account.kind !== 'SAVINGS' && account.kind !== 'GIRO')) return message('error.unknownAccount', { number: text.trim() })
  if (account.currency !== TERMS.currency) return message('error.currency')
  if (account.status === 'CLOSED') return errorText('ACCOUNT_CLOSED')
  if (account.status === 'DORMANT') return errorText('ACCOUNT_DORMANT')
  if (account.restriction !== 'NONE') return errorText('ACCOUNT_RESTRICTED')
  if (branch && account.branch !== branch) return errorText('BRANCH_SCOPE')
  return undefined
}

/** Checks that can be explained at a field. The engine repeats them and has the last word. */
export function checkApplication(draft: Application, settlement: Account | undefined, branch: string | undefined): Problem<ApplicationField>[] {
  const problems: Problem<ApplicationField>[] = []
  const account = settlementProblem(draft.settlement, settlement, branch)
  if (account) problems.push({ field: 'settlement', text: account })
  const parsed = parseAmount(draft.principal, TERMS.currency)
  if (!parsed.ok) problems.push({ field: 'principal', text: common.ref(`amount.${parsed.problem}`) })
  else if (!principalOf(draft.principal)) {
    problems.push({ field: 'principal', text: message('error.principal', { min: formatMoneyWithSymbol(TERMS.minPrincipal, 'IDR'), max: formatMoneyWithSymbol(TERMS.maxPrincipal, 'IDR') }) })
  }
  if (termOf(draft.term) === undefined) problems.push({ field: 'term', text: message('error.term', { min: TERMS.minTermMonths, max: TERMS.maxTermMonths }) })
  return problems
}

/** Why this account cannot pay the amount, if it cannot. */
export function sourceProblem(text: string, account: Account | undefined, amount: Decimal): TextRef | undefined {
  if (!text.trim()) return message('error.source.empty')
  if (!account || (account.kind !== 'SAVINGS' && account.kind !== 'GIRO')) return message('error.unknownAccount', { number: text.trim() })
  if (account.currency !== TERMS.currency) return message('error.currency')
  if (account.status !== 'ACTIVE') return errorText(account.status === 'CLOSED' ? 'ACCOUNT_CLOSED' : account.status === 'DORMANT' ? 'ACCOUNT_DORMANT' : 'ACCOUNT_INACTIVE')
  if (account.restriction === 'ALL' || account.restriction === 'DEBIT') return errorText('ACCOUNT_RESTRICTED')
  if (compare(account.availableBalance, amount) < 0) return message('error.funds', { amount: formatMoneyWithSymbol(account.availableBalance, 'IDR') })
  return undefined
}
