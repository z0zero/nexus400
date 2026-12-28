import { fromMinor, scaleOf, type Decimal } from './money'

/** Exact decimals for rules that need more than hundredths: interest rates, exchange rates and loan factors. */
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

export const pow10 = (exponent: number): bigint => 10n ** BigInt(exponent)

/** The value as a count of units with this many decimals. A digit beyond them is an error, never rounded away. */
export function toScaled(value: Decimal, scale: number): bigint {
  const match = DECIMAL.exec(value)
  const fraction = (match?.[3] ?? '').padEnd(scale, '0')
  if (!match || /[1-9]/.test(fraction.slice(scale))) throw new RangeError(`Not a decimal with ${scale} places: ${value}`)
  const units = BigInt(match[2]! + fraction.slice(0, scale))
  return match[1] ? -units : units
}

export function fromScaled(units: bigint, scale: number): Decimal {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0')
  const text = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
  return units < 0n ? `-${text}` : text
}

/** Quotient rounded half away from zero, the one rounding rule of the contract. */
export function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n
  const [top, bottom] = [numerator < 0n ? -numerator : numerator, denominator < 0n ? -denominator : denominator]
  const quotient = (2n * top + bottom) / (2n * bottom)
  return negative ? -quotient : quotient
}

/** An exact fraction of one currency unit, rounded to the scale in which that currency posts. */
export function toMoney(numerator: bigint, denominator: bigint, currency: string): Decimal {
  const scale = scaleOf(currency)
  return fromMinor(divideHalfUp(numerator * pow10(scale), denominator) * pow10(2 - scale))
}
