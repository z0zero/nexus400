import { fromMinor, scaleOf, toMinor, type Decimal } from './money'

/** Interest and tax formulas of SPEC section 6: actual days over 365, half up, every step in BigInt. */

const RATE = /^(\d+)(?:\.(\d{1,6}))?$/

/** A rate in millionths of a percent. */
function rateUnits(rate: Decimal): bigint {
  const match = RATE.exec(rate)
  if (!match) throw new RangeError(`Not a rate: ${rate}`)
  return BigInt(match[1]! + (match[2] ?? '').padEnd(6, '0'))
}

/** Amounts here are never negative, so half up is one addition. */
const divideHalfUp = (value: bigint, divisor: bigint): bigint => (2n * value + divisor) / (2n * divisor)

/** Rounds hundredths-of-a-step to the smallest unit the currency posts: whole rupiah, cents elsewhere. */
function toPosting(value: bigint, unitsPerMinor: bigint, currency: string): Decimal {
  const step = 10n ** BigInt(2 - scaleOf(currency))
  return fromMinor(divideHalfUp(value, unitsPerMinor * step) * step)
}

/** round(round6(balance * rate * days / 36500)), the running total an accrual posts. */
export function interestOf(balance: Decimal, rate: Decimal, days: number, currency: string): Decimal {
  const sixDecimals = divideHalfUp(toMinor(balance) * rateUnits(rate) * BigInt(days), 36_500n * 100n)
  return toPosting(sixDecimals, 10_000n, currency)
}

export interface TaxRule {
  /** Percent, for example 20.000000. */
  ratePercent: Decimal
  /** Largest IDR balance or placement whose interest is exempt. */
  exemptUpTo: Decimal
}

/** Final tax on deposit interest. The exemption looks at the balance, not at the interest. */
export function interestTax(gross: Decimal, balance: Decimal, currency: string, rule: TaxRule): Decimal {
  if (currency === 'IDR' && toMinor(balance) <= toMinor(rule.exemptUpTo)) return '0.00'
  return toPosting(toMinor(gross) * rateUnits(rule.ratePercent), 100_000_000n, currency)
}

/** The rate of the highest tier the balance reaches. It applies to the whole balance. */
export function tierRate(tiers: readonly { minBalance: Decimal; rate: Decimal }[], balance: Decimal): Decimal {
  return tiers.filter(({ minBalance }) => toMinor(minBalance) <= toMinor(balance)).at(-1)?.rate ?? '0.000000'
}
