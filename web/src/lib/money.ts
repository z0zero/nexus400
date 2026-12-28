import catalogue from '@contracts/catalog/currencies.json'

/** Money travels as a decimal string and is calculated in BigInt hundredths. Binary floating point is never used. */
export type Decimal = string

const PLAIN = /^(-?)(\d+)(?:\.(\d+))?$/
const MINUS = '\u2212'
const LIMIT = toMinor(catalogue.maxCommandAmount)

export function toMinor(value: Decimal): bigint {
  const match = PLAIN.exec(value)
  if (!match) throw new RangeError(`Not a decimal: ${value}`)
  const fraction = (match[3] ?? '').padEnd(2, '0')
  if (/[1-9]/.test(fraction.slice(2))) throw new RangeError(`More than two decimals: ${value}`)
  const minor = BigInt(match[2] + fraction.slice(0, 2))
  return match[1] ? -minor : minor
}

export function fromMinor(minor: bigint): Decimal {
  const digits = (minor < 0n ? -minor : minor).toString().padStart(3, '0')
  return `${minor < 0n ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

export const add = (...values: Decimal[]): Decimal => fromMinor(values.reduce((sum, value) => sum + toMinor(value), 0n))
export const subtract = (left: Decimal, right: Decimal): Decimal => fromMinor(toMinor(left) - toMinor(right))
export const compare = (left: Decimal, right: Decimal): number => Number(toMinor(left) > toMinor(right)) - Number(toMinor(left) < toMinor(right))
export const isZero = (value: Decimal): boolean => /^-?0*(\.0*)?$/.test(value)

/** Share of a total in whole percent. Used for labels only, never for postings. */
export function percentOf(part: Decimal, total: Decimal): number {
  const whole = toMinor(total)
  return whole === 0n ? 0 : Number((toMinor(part) * 1000n) / whole + 5n) / 10 | 0
}

/** The same share as text. A small part is not nothing, so it never reads as 0%. */
export function shareOf(part: Decimal, total: Decimal): string {
  const percent = percentOf(part, total)
  return percent === 0 && !isZero(part) ? '<1%' : `${percent}%`
}

export function currencyOf(code: string) {
  return catalogue.currencies.find((currency) => currency.code === code)
}

export const scaleOf = (currency: string): number => currencyOf(currency)?.postingScale ?? 2

/** Formats any decimal string as 1.250.000,00 in every interface language. Extra non-zero digits are kept, never rounded away. */
export function formatDecimal(value: Decimal, fractionDigits: number): string {
  const match = PLAIN.exec(value)
  if (!match) return value
  const whole = match[2]!.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+$)/g, '.')
  const significant = (match[3] ?? '').replace(/0+$/, '')
  const fraction = significant.padEnd(fractionDigits, '0')
  const negative = match[1] && !isZero(value) ? MINUS : ''
  return `${negative}${whole}${fraction ? `,${fraction}` : ''}`
}

/** An IDR amount shows no decimals unless it has some, because rupiah post in whole units. */
export function formatMoney(value: Decimal, currency: string): string {
  const scale = scaleOf(currency)
  const hasFraction = /\.\d*[1-9]/.test(value)
  return formatDecimal(value, hasFraction ? Math.max(scale, 2) : scale)
}

/** Indonesian spelling puts the symbol directly before the number: Rp5.000. */
export function formatMoneyWithSymbol(value: Decimal, currency: string): string {
  const text = formatMoney(value, currency)
  const symbol = currencyOf(currency)?.symbol ?? `${currency} `
  return text.startsWith(MINUS) ? `${MINUS}${symbol}${text.slice(1)}` : `${symbol}${text}`
}

export type AmountProblem = 'EMPTY' | 'FORMAT' | 'SCALE' | 'RANGE'
export type ParsedAmount = { ok: true; value: Decimal } | { ok: false; problem: AmountProblem }

/**
 * Reads what a person typed. Dots group thousands and a comma starts decimals, whatever the interface language.
 * Anything ambiguous, such as 500,000 or 12.5, is refused instead of guessed.
 */
export function parseAmount(text: string, currency: string): ParsedAmount {
  const compact = text.replace(/^\s*(Rp|US\$|S\$|€)/i, '').replace(/\s/g, '')
  if (compact === '') return { ok: false, problem: 'EMPTY' }
  const match = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(compact)
  if (!match) return { ok: false, problem: 'FORMAT' }
  const fraction = (match[2] ?? '').padEnd(2, '0')
  if (/[1-9]/.test(fraction.slice(scaleOf(currency)))) return { ok: false, problem: 'SCALE' }
  const minor = BigInt(match[1]!.replaceAll('.', '') + fraction)
  if (minor <= 0n || minor > LIMIT) return { ok: false, problem: 'RANGE' }
  return { ok: true, value: fromMinor(minor) }
}
