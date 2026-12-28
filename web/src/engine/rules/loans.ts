/** Annuity loan formulas of SPEC section 7. Pure functions over exact scaled integers. */
import { BASE_CURRENCY, postingScale } from '../catalog'
import { addMonths, daysBetween } from '../calendar'
import { type Minor, FACTOR_SCALE, STORAGE_SCALE, divideHalfUp, formatMoney, parseMoney, parseRate, pow10, roundToPosting } from '../money'
import type { Account, Instalment, Loan } from '../types'
import { ledger } from '../accounts'
import { simpleInterest } from './interest'

const ONE = pow10(FACTOR_SCALE)
const LOAN_SCALE = postingScale(BASE_CURRENCY)

/** i = round12(rate / 1200) */
export function monthlyRate(annualRate: bigint): bigint {
  return divideHalfUp(annualRate * pow10(6), 1200n)
}

/** f = 1, repeated n times f = round12(f * (1 + i)) */
export function growthFactor(rate: bigint, months: number): bigint {
  let factor = ONE
  for (let month = 0; month < months; month += 1) factor = divideHalfUp(factor * (ONE + rate), ONE)
  return factor
}

/** payment = round(round6(principal * i * f) / (f - 1)), or round(principal / n) for a zero rate. */
export function annuityPayment(principal: Minor, annualRate: bigint, months: number, scale = LOAN_SCALE): Minor {
  const rate = monthlyRate(annualRate)
  if (rate === 0n) return roundToPosting(principal, BigInt(months) * pow10(STORAGE_SCALE), scale)
  const factor = growthFactor(rate, months)
  const product6 = divideHalfUp(principal * rate * factor, pow10(STORAGE_SCALE + 2 * FACTOR_SCALE - 6))
  return roundToPosting(product6 * pow10(FACTOR_SCALE - 6), factor - ONE, scale)
}

export function instalmentPlan(principal: Minor, annualRate: bigint, months: number, start: string, scale = LOAN_SCALE): { payment: Minor; instalments: Instalment[] } {
  const rate = monthlyRate(annualRate)
  const payment = annuityPayment(principal, annualRate, months, scale)
  const instalments: Instalment[] = []
  let outstanding = principal
  for (let number = 1; number <= months; number += 1) {
    const interest = roundToPosting(outstanding * rate, pow10(STORAGE_SCALE + FACTOR_SCALE), scale)
    const share = number === months ? outstanding : payment - interest
    outstanding -= share
    instalments.push({
      number, dueDate: addMonths(start, number), principal: formatMoney(share), interest: formatMoney(interest),
      penalty: null, status: 'SCHEDULED', recognisedOn: null, paidOn: null, paidReference: null,
    })
  }
  return { payment, instalments }
}

/** Penalty at collection, for the days since the instalment was recognised as due. */
export function penaltyFor(loan: Loan, instalment: Instalment, businessDate: string): Minor {
  if (instalment.recognisedOn === null) return 0n
  const days = Math.max(daysBetween(instalment.recognisedOn, businessDate), 0)
  return simpleInterest(parseMoney(instalment.principal) + parseMoney(instalment.interest), parseRate(loan.penaltyRate), days, LOAN_SCALE)
}

export interface PayoffQuote {
  readonly principal: Minor
  readonly interestDue: Minor
  readonly accruedInterest: Minor
  readonly penalty: Minor
  readonly total: Minor
}

export function payoffQuote(loan: Loan, account: Account, businessDate: string): PayoffQuote {
  const principal = ledger(account)
  let interestDue = 0n
  let penalty = 0n
  let scheduled = 0n
  let accrualStart = loan.startDate
  for (const instalment of loan.instalments) {
    if (instalment.status === 'SCHEDULED') scheduled += parseMoney(instalment.principal)
    else accrualStart = instalment.dueDate
    if (instalment.status !== 'DUE') continue
    interestDue += parseMoney(instalment.interest)
    penalty += penaltyFor(loan, instalment, businessDate)
  }
  const accruedInterest = simpleInterest(scheduled, parseRate(loan.rate), Math.max(daysBetween(accrualStart, businessDate), 0), LOAN_SCALE)
  return { principal, interestDue, accruedInterest, penalty, total: principal + interestDue + accruedInterest + penalty }
}
