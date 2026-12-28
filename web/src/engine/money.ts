/**
 * Exact money arithmetic. Every amount is a BigInt count of storage units (hundredths),
 * rates and accruals are scaled to 6 decimals, loan factors to 12. Number is never used for money.
 */
export type Minor = bigint

export const STORAGE_SCALE = 2
export const RATE_SCALE = 6
export const ACCRUAL_SCALE = 6
export const FACTOR_SCALE = 12

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

export function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent)
}

export function absolute(value: bigint): bigint {
  return value < 0n ? -value : value
}

export function minimum(a: bigint, b: bigint): bigint {
  return a < b ? a : b
}

/** Integer quotient rounded HALF_UP, meaning half away from zero. */
export function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError('Division by zero')
  const negative = numerator < 0n !== denominator < 0n
  const n = absolute(numerator)
  const d = absolute(denominator)
  const quotient = (2n * n + d) / (2n * d)
  return negative ? -quotient : quotient
}

/** A decimal literal as units at its own scale, or null when the text is not a plain decimal. */
export function parseDecimal(text: string): { units: bigint; scale: number } | null {
  const match = DECIMAL.exec(text)
  if (!match) return null
  const fraction = match[3] ?? ''
  const units = BigInt(`${match[2]}${fraction}`)
  return { units: match[1] === '-' ? -units : units, scale: fraction.length }
}

/** Parses a decimal string to the given scale. Non-zero digits beyond the scale are refused. */
export function parseScaled(text: string, scale: number): bigint {
  const decimal = parseDecimal(text)
  if (!decimal) throw new RangeError(`Not a decimal: ${text}`)
  if (decimal.scale <= scale) return decimal.units * pow10(scale - decimal.scale)
  const divisor = pow10(decimal.scale - scale)
  if (decimal.units % divisor !== 0n) throw new RangeError(`More than ${scale} decimals: ${text}`)
  return decimal.units / divisor
}

export function formatScaled(value: bigint, scale: number): string {
  const digits = absolute(value).toString().padStart(scale + 1, '0')
  const sign = value < 0n ? '-' : ''
  if (scale === 0) return sign + digits
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`
}

export const parseMoney = (text: string): Minor => parseScaled(text, STORAGE_SCALE)
export const formatMoney = (value: Minor): string => formatScaled(value, STORAGE_SCALE)
export const parseRate = (text: string): bigint => parseScaled(text, RATE_SCALE)
export const formatRate = (value: bigint): string => formatScaled(value, RATE_SCALE)
export const parseAccrual = (text: string): bigint => parseScaled(text, ACCRUAL_SCALE)
export const formatAccrual = (value: bigint): string => formatScaled(value, ACCRUAL_SCALE)

/** Rounds an exact fraction to a currency's posting scale and returns storage units. */
export function roundToPosting(numerator: bigint, denominator: bigint, postingScale: number): Minor {
  return divideHalfUp(numerator * pow10(postingScale), denominator) * pow10(STORAGE_SCALE - postingScale)
}

/** Rounds an accrual (6 decimals) to the posting scale. */
export function roundAccrual(accrued: bigint, postingScale: number): Minor {
  return roundToPosting(accrued, pow10(ACCRUAL_SCALE), postingScale)
}

/** True when the amount has no digit below the posting scale. */
export function fitsPostingScale(value: Minor, postingScale: number): boolean {
  return value % pow10(STORAGE_SCALE - postingScale) === 0n
}

export function sum(values: Iterable<bigint>): bigint {
  let total = 0n
  for (const value of values) total += value
  return total
}
