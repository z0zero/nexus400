/**
 * Pipeline check 3: payload shape from the catalogue descriptors, then amounts.
 * Null and blank values count as missing. An unknown field is refused, not ignored. Identifiers and
 * free text lose the whitespace around them first; amounts, dates and enumerations are taken as sent.
 */
import { maxCommandAmount, postingScale } from './catalog'
import { isIsoDate } from './calendar'
import { reject } from './errors'
import { type Minor, STORAGE_SCALE, fitsPostingScale, parseDecimal, parseMoney, pow10 } from './money'

type Scalar = { kind: 'ref' | 'text' | 'int' | 'date' | 'money' } | { kind: 'enum'; values: readonly string[] }
type Field = { name: string; optional: boolean; type: Scalar | { kind: 'list'; fields: readonly Field[] } }
type Clean = Record<string, unknown>

/** Text limits of the REST contract. */
const MAX_LENGTH = { ref: 64, text: 140 } as const
const LIST_BOUNDS: Readonly<Record<string, readonly [number, number]>> = { PAYROLL_BATCH: [1, 500], GL_JOURNAL: [2, 500] }
/** The only characters the contract calls whitespace. A no-break space, for example, is content. */
const WHITESPACE = ' \t\n\r'
const FIELD_NAME = /^[A-Za-z0-9]{1,40}$/
const ZERO_ALLOWED: ReadonlySet<string> = new Set(['countedAmount'])

function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else current += char
  }
  return [...parts, current]
}

function parseField(name: string, descriptor: string): Field {
  const optional = descriptor.endsWith('?')
  const text = optional ? descriptor.slice(0, -1) : descriptor
  const list = /^list\((.*)\)$/.exec(text)
  if (list) {
    const fields = splitTopLevel(list[1] ?? '').map((part) => {
      const colon = part.indexOf(':')
      return parseField(part.slice(0, colon), part.slice(colon + 1))
    })
    return { name, optional, type: { kind: 'list', fields } }
  }
  const values = /^enum\((.*)\)$/.exec(text)
  if (values) return { name, optional, type: { kind: 'enum', values: (values[1] ?? '').split(',') } }
  return { name, optional, type: { kind: text as 'ref' | 'text' | 'int' | 'date' | 'money' } }
}

const cache = new Map<string, readonly Field[]>()

function fieldsOf(operation: string, payload: Readonly<Record<string, string>>): readonly Field[] {
  let fields = cache.get(operation)
  if (!fields) {
    fields = Object.entries(payload).map(([name, descriptor]) => parseField(name, descriptor))
    cache.set(operation, fields)
  }
  return fields
}

function invalid(field: string, detail: string): never {
  return reject('VALIDATION_FAILED', { field, detail })
}

/** The name comes from the caller, so an answer repeats it only when it looks like the name of a field. */
function refuseUnknown(prefix: string, name: string): never {
  return reject('VALIDATION_FAILED', { detail: 'the request holds a field that this operation does not have', ...(FIELD_NAME.test(name) ? { field: prefix + name } : {}) })
}

function trimmed(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && WHITESPACE.includes(text.charAt(start))) start += 1
  while (end > start && WHITESPACE.includes(text.charAt(end - 1))) end -= 1
  return text.slice(start, end)
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && trimmed(value) === '')
}

const hasControlCharacter = (text: string): boolean => Array.from(text).some((char) => char < ' ' || (char >= '\u007f' && char <= '\u009f'))

function plainText(kind: 'ref' | 'text', value: unknown, path: string): string {
  if (typeof value !== 'string') return invalid(path, 'must be text')
  const text = trimmed(value)
  if (hasControlCharacter(text)) return invalid(path, 'must not hold control characters')
  return [...text].length <= MAX_LENGTH[kind] ? text : invalid(path, `must not exceed ${MAX_LENGTH[kind]} characters`)
}

function scalar(type: Scalar, value: unknown, path: string): unknown {
  switch (type.kind) {
    case 'int':
      return Number.isSafeInteger(value) ? value : invalid(path, 'must be a whole number')
    case 'date':
      return typeof value === 'string' && isIsoDate(value) ? value : invalid(path, 'must be a date yyyy-MM-dd')
    case 'enum':
      return typeof value === 'string' && type.values.includes(value) ? value : invalid(path, `must be one of ${type.values.join(', ')}`)
    case 'money':
      return value
    default:
      return plainText(type.kind, value, path)
  }
}

function record(fields: readonly Field[], source: Readonly<Record<string, unknown>>, prefix: string, operation: string): Clean {
  const clean: Clean = {}
  const unknown = Object.keys(source).find((name) => !isBlank(source[name]) && !fields.some((field) => field.name === name))
  if (unknown !== undefined) refuseUnknown(prefix, unknown)
  for (const field of fields) {
    const path = prefix + field.name
    const value = source[field.name]
    if (isBlank(value)) {
      if (!field.optional) invalid(path, 'is required')
      continue
    }
    clean[field.name] = field.type.kind === 'list' ? items(field.type.fields, value, path, operation) : scalar(field.type, value, path)
  }
  return clean
}

function items(fields: readonly Field[], value: unknown, path: string, operation: string): Clean[] {
  if (!Array.isArray(value)) return invalid(path, 'must be a list')
  const [least, most] = LIST_BOUNDS[operation] ?? [0, Number.MAX_SAFE_INTEGER]
  if (value.length < least) return invalid(path, `must hold at least ${least} lines`)
  if (value.length > most) return invalid(path, `must hold at most ${most} lines`)
  return value.map((item: unknown, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return invalid(`${path}[${index}]`, 'must be an object')
    return record(fields, item as Record<string, unknown>, `${path}[${index}].`, operation)
  })
}

function amounts(fields: readonly Field[], clean: Clean, prefix: string): void {
  for (const field of fields) {
    const value = clean[field.name]
    if (value === undefined) continue
    if (field.type.kind === 'list') {
      const nested = field.type.fields
      ;(value as Clean[]).forEach((item, index) => amounts(nested, item, `${prefix}${field.name}[${index}].`))
    } else if (field.type.kind === 'money' && !isCommandAmount(value, ZERO_ALLOWED.has(field.name))) {
      reject('AMOUNT_INVALID', { field: prefix + field.name })
    }
  }
}

function isCommandAmount(value: unknown, zeroAllowed: boolean): boolean {
  if (typeof value !== 'string') return false
  const decimal = parseDecimal(value)
  if (!decimal || value.startsWith('-')) return false
  if (decimal.units === 0n) return zeroAllowed
  const factor = pow10(Math.max(decimal.scale - STORAGE_SCALE, 0))
  const units = decimal.units * pow10(Math.max(STORAGE_SCALE - decimal.scale, 0))
  return units <= maxCommandAmount * factor
}

/** Money text with at least two decimals and no superfluous zeros, so equal amounts compare equal. */
export function canonicalAmount(text: string): string {
  const [whole = '0', fraction = ''] = text.split('.')
  return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.replace(/0+$/, '').padEnd(STORAGE_SCALE, '0')}`
}

function canonicalFields(fields: readonly Field[], clean: Clean): Clean {
  const result: Clean = {}
  for (const field of fields) {
    const value = clean[field.name]
    if (value === undefined) continue
    if (field.type.kind === 'list') {
      const nested = field.type.fields
      result[field.name] = (value as Clean[]).map((item) => canonicalFields(nested, item))
    } else result[field.name] = field.type.kind === 'money' ? canonicalAmount(value as string) : value
  }
  return result
}

/** True for half of a surrogate pair in a name or a text. With the flag u, a whole pair is one character of another category. */
function holdsHalfPair(value: unknown): boolean {
  if (typeof value === 'string') return /\p{Surrogate}/u.test(value)
  return typeof value === 'object' && value !== null && Object.entries(value).some(([name, member]) => holdsHalfPair(name) || holdsHalfPair(member))
}

/** A payload that an engine can read and store as it is: a JSON object that has a UTF-8 form. */
export function isReadable(payload: unknown): payload is Record<string, unknown> {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload) && !holdsHalfPair(payload)
}

/** Validates shape, then amounts, and returns the payload with canonical amounts. */
export function validatePayload(operation: string, descriptors: Readonly<Record<string, string>>, payload: unknown): Clean {
  if (!isReadable(payload)) return reject('VALIDATION_FAILED', { detail: 'the payload is no JSON object in UTF-8' })
  const fields = fieldsOf(operation, descriptors)
  const clean = record(fields, payload, '', operation)
  amounts(fields, clean, '')
  return canonicalFields(fields, clean)
}

/** Converts a validated amount once its currency is known. */
export function postingAmount(text: string, currency: string, field = 'amount'): Minor {
  const decimal = parseDecimal(text)
  if (!decimal || decimal.scale > STORAGE_SCALE) return reject('AMOUNT_SCALE', { field })
  const amount = parseMoney(text)
  return fitsPostingScale(amount, postingScale(currency)) ? amount : reject('AMOUNT_SCALE', { field })
}

/** The contract sorts names by code point. Strings compare by UTF-16 unit, which puts a surrogate pair before U+E000. */
function byCodePoint(left: string, right: string): number {
  let at = 0
  while (at < left.length && left[at] === right[at]) at += 1
  return (left.codePointAt(at) ?? -1) - (right.codePointAt(at) ?? -1)
}

/** JSON with keys sorted by code point and without null or undefined members. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, member]) => member !== null && member !== undefined)
      .sort(([a], [b]) => byCodePoint(a, b))
    return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
