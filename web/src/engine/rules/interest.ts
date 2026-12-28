/** Interest and tax formulas of SPEC section 6. Pure functions, day count actual/365. */
import { BASE_CURRENCY, postingScale } from '../catalog'
import { type Minor, STORAGE_SCALE, divideHalfUp, formatAccrual, formatMoney, parseAccrual, parseMoney, parseRate, pow10, roundAccrual, roundToPosting } from '../money'
import { parameterMoney } from '../risk'
import type { Account, EngineState } from '../types'

const RATE_UNITS = pow10(6)

/** round6(balance * rate * days / 36500), multiplication before division. */
export function accrualOf(balance: Minor, rate: bigint, days: number): bigint {
  // balance has 2 decimals and rate 6, the result has 6: 10^6 / 10^8 leaves 100 in the divisor.
  return divideHalfUp(balance * rate * BigInt(days), 36500n * pow10(STORAGE_SCALE))
}

/** round(balance * rate * days / 36500) at the posting scale. */
export function simpleInterest(balance: Minor, rate: bigint, days: number, scale: number): Minor {
  return roundToPosting(balance * rate * BigInt(days), 36500n * pow10(STORAGE_SCALE) * RATE_UNITS, scale)
}

/** round(amount * percent / 100) at the posting scale. */
export function percentOf(amount: Minor, percent: bigint, scale: number): Minor {
  return roundToPosting(amount * percent, 100n * pow10(STORAGE_SCALE) * RATE_UNITS, scale)
}

export function interestTax(state: EngineState, gross: Minor, currency: string, basis: Minor): Minor {
  if (currency === BASE_CURRENCY && basis <= parameterMoney(state, 'tax.interest.exemptUpTo')) return 0n
  return percentOf(gross, parseRate(state.parameters['tax.interest.ratePercent']?.value ?? '0'), postingScale(currency))
}

export interface AccrualUpdate {
  readonly accruedInterest: string
  readonly accruedPosted: string
  /** Amount to post so the GL equals the rounded running total. */
  readonly delta: Minor
}

export function accrueTo(account: Account, accrued: bigint): AccrualUpdate {
  const posted = roundAccrual(accrued, postingScale(account.currency))
  return { accruedInterest: formatAccrual(accrued), accruedPosted: formatMoney(posted), delta: posted - parseMoney(account.accruedPosted) }
}

export function accrueBy(account: Account, increment: bigint): AccrualUpdate {
  return accrueTo(account, parseAccrual(account.accruedInterest) + increment)
}
