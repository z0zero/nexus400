import { divideHalfUp, toMoney, toScaled } from './exact'
import { toMinor, type Decimal } from './money'

/** Interest and tax formulas of SPEC section 6: actual days over 365, half up, every step in BigInt. */
const rateUnits = (rate: Decimal): bigint => toScaled(rate, 6)

/** round(round6(balance * rate * days / 36500)), the running total an accrual posts. */
export function interestOf(balance: Decimal, rate: Decimal, days: number, currency: string): Decimal {
  const sixDecimals = divideHalfUp(toMinor(balance) * rateUnits(rate) * BigInt(days), 36_500n * 100n)
  return toMoney(sixDecimals, 1_000_000n, currency)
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
  // Hundredths, millionths of a percent, and the percent itself.
  return toMoney(toMinor(gross) * rateUnits(rule.ratePercent), 100n * 1_000_000n * 100n, currency)
}

/** The rate of the highest tier the balance reaches. It applies to the whole balance. */
export function tierRate(tiers: readonly { minBalance: Decimal; rate: Decimal }[], balance: Decimal): Decimal {
  return tiers.filter(({ minBalance }) => toMinor(minBalance) <= toMinor(balance)).at(-1)?.rate ?? '0.000000'
}
