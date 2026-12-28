import type { Parameter } from '@/data/parameters'
import { formatDecimal, formatMoneyWithSymbol, parseAmount } from '@/lib/money'

/** Percentages as the catalogue stores them, with six decimals, shown without empty ones. */
export const formatPercent = (rate: string): string => `${formatDecimal(rate, 0)}%`

/** The parts of a parameter that decide which values it accepts. */
export type Limits = Pick<Parameter, 'type' | 'min' | 'max' | 'value'>
export type ValueProblem = 'EMPTY' | 'FORMAT' | 'SCALE' | 'RANGE' | 'SAME'
export type ParsedValue = { ok: true; value: string } | { ok: false; problem: ValueProblem }

const RATE_DECIMALS = 6

/** A comma starts decimals, as everywhere on screen. 12.5 could mean two things, so it is refused. */
function parseRate(text: string): ParsedValue {
  const match = /^(\d{1,3})(?:,(\d+))?$/.exec(text.replace(/\s|%$/g, ''))
  if (!match) return { ok: false, problem: 'FORMAT' }
  const [whole, decimals = ''] = [Number(match[1]), match[2]]
  if (decimals.length > RATE_DECIMALS) return { ok: false, problem: 'SCALE' }
  if (whole > 100 || (whole === 100 && /[1-9]/.test(decimals))) return { ok: false, problem: 'RANGE' }
  return { ok: true, value: `${whole}.${decimals.padEnd(RATE_DECIMALS, '0')}` }
}

function parseInteger(text: string, { min, max }: Limits): ParsedValue {
  const digits = text.trim()
  if (!/^\d{1,9}$/.test(digits)) return { ok: false, problem: 'FORMAT' }
  const value = Number(digits)
  return value < (min ?? 0) || value > (max ?? value) ? { ok: false, problem: 'RANGE' } : { ok: true, value: String(value) }
}

/** Zero is a valid limit here, unlike a zero amount in a transfer. */
const parseMoney = (text: string): ParsedValue => (/^\s*(Rp)?\s*0+(,0{1,2})?\s*$/i.test(text) ? { ok: true, value: '0.00' } : parseAmount(text, 'IDR'))

/** Reads a new value by the rules of PARAMETER_UPDATE in section 5 of the contract, in the form the engine stores. */
export function parseValue(parameter: Limits, text: string): ParsedValue {
  if (!text.trim()) return { ok: false, problem: 'EMPTY' }
  const parsed = parameter.type === 'RATE' ? parseRate(text) : parameter.type === 'INTEGER' ? parseInteger(text, parameter) : parseMoney(text)
  return parsed.ok && parsed.value === parameter.value ? { ok: false, problem: 'SAME' } : parsed
}

/** A value without its unit. Counts get theirs from the dictionary. */
export const showValue = (type: Parameter['type'], value: string): string => (type === 'RATE' ? formatPercent(value) : type === 'MONEY_IDR' ? formatMoneyWithSymbol(value, 'IDR') : value)
