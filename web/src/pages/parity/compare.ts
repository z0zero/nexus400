import type { NormalisedState, Scenario } from '@/engine'

/**
 * The one comparison of parity runs. The page and tools/parity/run.mjs both use this file, so a visitor sees the same
 * verdict as the recorded evidence. Node runs it as it is, therefore it imports types only.
 */
export type Json = string | number | boolean | null | undefined | readonly Json[] | { readonly [key: string]: Json }
type Fields = { readonly [key: string]: Json }

/** A normalised document of SPEC section 11 without the name of the engine, which is never compared. */
export type Outcome = Omit<NormalisedState, 'engine'>

export interface Difference {
  /** Rows are named by what identifies them, for example accounts.001400000001.ledger. */
  readonly path: string
  readonly expected: Json
  readonly actual: Json
}

const ascending = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const isList = (value: Json): value is readonly Json[] => Array.isArray(value)
const isFields = (value: Json): value is Fields => typeof value === 'object' && value !== null && !isList(value)
const join = (path: string, name: string): string => (path === '' ? name : `${path}.${name}`)

/** Leaves out the engine and everything JSON leaves out. */
export function outcomeOf(document: object): Outcome {
  const fields = Object.entries(JSON.parse(JSON.stringify(document)) as object)
  return Object.fromEntries(fields.filter(([name]) => name !== 'engine')) as unknown as Outcome
}

const nameOf = (row: Fields): Json => row.id ?? row.label ?? row.accountNo ?? (row.kind && `${String(row.kind)} ${String(row.businessDate)}`)

/** The names of all rows, or nothing when a row has no name or two rows share one. Then only the position tells them apart. */
function namesOf(rows: readonly Json[]): string[] | undefined {
  // The lines of a journal are told apart by their position, because two of them may belong to one account.
  const names = rows.map((row) => (isFields(row) && !row.drCr ? nameOf(row) : undefined))
  return names.every((name) => typeof name === 'string') && new Set(names).size === names.length ? (names as string[]) : undefined
}

function compareLists(expected: readonly Json[], actual: readonly Json[], path: string): Difference[] {
  const [left, right] = [namesOf(expected), namesOf(actual)]
  if (!left || !right) return Array.from({ length: Math.max(expected.length, actual.length) }, (_, index) => differences(expected[index], actual[index], `${path}[${index}]`)).flat()
  const found = [...new Set([...left, ...right])].flatMap((name) => differences(expected[left.indexOf(name)], actual[right.indexOf(name)], join(path, name)))
  const common = (names: string[], others: string[]) => names.filter((name) => others.includes(name))
  const moved = common(left, right).join() !== common(right, left).join()
  return moved ? [...found, { path: join(path, 'order'), expected: left, actual: right }] : found
}

/** Every place where two values differ. An empty list means that they are the same text. */
export function differences(expected: Json, actual: Json, path = ''): Difference[] {
  if (isList(expected) && isList(actual)) return compareLists(expected, actual, path)
  if (isFields(expected) && isFields(actual)) return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort(ascending).flatMap((key) => differences(expected[key], actual[key], join(path, key)))
  return expected === actual ? [] : [{ path, expected, actual }]
}

export const compareOutcomes = (expected: object, actual: object): Difference[] => differences(outcomeOf(expected) as unknown as Json, outcomeOf(actual) as unknown as Json)

/** What the scenario states by hand, independent of every engine: the result of each step and the anchors after the last one. */
export function unmet({ steps, anchors = {} }: Scenario, outcome: Outcome): Difference[] {
  const ledger = Object.fromEntries(outcome.accounts.map((account) => [account.accountNo, account.ledger]))
  return [
    ...steps.flatMap(({ id, expect }, index) => {
      const step = outcome.steps[index] as unknown as Fields | undefined
      const replayed = expect.counts ? undefined : (expect.replayed ?? false)
      const wanted: Fields = { ...expect, ...(replayed === undefined ? {} : { replayed, error: expect.error ?? null }) }
      return Object.entries(wanted).flatMap(([name, value]) => differences(value, step?.[name], `expect.${id}.${name}`))
    }),
    ...Object.entries(anchors.ledger ?? {}).flatMap(([account, amount]) => differences(amount, ledger[account], `anchor.ledger.${account}`)),
    ...Object.entries(anchors.gl ?? {}).flatMap(([key, amount]) => differences(amount, outcome.gl[key] ?? '0.00', `anchor.gl.${key}`)),
    ...(anchors.journalCount === undefined ? [] : differences(anchors.journalCount, outcome.journals.length, 'anchor.journalCount')),
  ]
}

/** Compact JSON with sorted keys. Two outcomes are the same exactly when this text is the same, so its digest stands for all of it. */
export function canonical(value: Json): string {
  if (isList(value)) return `[${value.map(canonical).join(',')}]`
  if (!isFields(value)) return JSON.stringify(value)
  return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort(ascending).map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
}

export const canonicalOutcome = (document: object): string => canonical(outcomeOf(document) as unknown as Json)
