/** Readable comparison of two normalised documents. */
import type { NormalisedState } from '@/engine'

type Json = string | number | boolean | null | undefined | readonly Json[] | { readonly [key: string]: Json }

const ascending = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const isRecord = (value: Json): value is { readonly [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Lists every differing path as "path: expected X, simulation Y". */
export function differences(expected: Json, actual: Json, path = ''): string[] {
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const length = Math.max(expected.length, actual.length)
    return Array.from({ length }, (_, index) => differences(expected[index] as Json, actual[index] as Json, `${path}[${index}]`)).flat()
  }
  if (isRecord(expected) && isRecord(actual)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort(ascending)
    return keys.flatMap((key) => differences(expected[key], actual[key], path === '' ? key : `${path}.${key}`))
  }
  if (Object.is(expected, actual)) return []
  return [`${path}: expected ${JSON.stringify(expected)}, simulation ${JSON.stringify(actual)}`]
}

/** Identifies the engine only; everything else must match. Line order is made canonical on both sides. */
export function comparable(document: NormalisedState): Json {
  const { engine: _engine, ...rest } = document
  const journals = rest.journals.map((journal) => ({ ...journal, lines: [...journal.lines].sort((a, b) => ascending(JSON.stringify(a), JSON.stringify(b))) }))
  return JSON.parse(JSON.stringify({ ...rest, journals })) as Json
}
