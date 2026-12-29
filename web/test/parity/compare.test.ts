/** The parity check is only worth something if it notices every difference. */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { NormalisedState, Scenario } from '@/engine'
import { canonicalOutcome, compareOutcomes, differences, outcomeOf, unmet, type Json, type Outcome } from '@/pages/parity/compare'
import { mutate, type Mutation, MUTATIONS } from '@/pages/parity/mutations'
import { type Schema, violations } from './schema'

const contracts = fileURLToPath(new URL('../../../contracts/', import.meta.url))
const read = <T>(path: string): T => JSON.parse(readFileSync(contracts + path, 'utf8')) as T
const ids = readdirSync(`${contracts}fixtures/expected`).map((name) => name.replace('.json', '')).sort()
const expectedOf = (id: string) => read<NormalisedState>(`fixtures/expected/${id}.json`)
const scenarioOf = (id: string) => read<Scenario>(`fixtures/scenarios/${id}.json`)
const schema = read<Schema>('schema/normalised-state.schema.json')
const monthEnd = 'SC-012-month-end'

const refused = ({ steps }: Outcome) => steps.some(({ error }) => typeof error === 'string')
const posted = ({ journals }: Outcome) => journals.length > 0
/** Which documents have a value of that kind to change. */
const HOLDS: Readonly<Record<Mutation, (outcome: Outcome) => boolean>> = {
  balance: () => true,
  amount: posted,
  side: posted,
  error: refused,
  field: refused,
  status: ({ steps }) => steps.some(({ status }) => status !== undefined),
  items: ({ batches }) => batches.length > 0,
}

describe('one changed value', () => {
  it.each(MUTATIONS)('is found in every scenario that has one: %s', (mutation) => {
    const changed = ids.flatMap((id) => {
      const expected = outcomeOf(expectedOf(id))
      const result = mutate(expected, mutation)
      if (!result) return []
      const found = compareOutcomes(expected, result.outcome)
      expect(found.map(({ path }) => path), id).toEqual([result.path])
      expect(canonicalOutcome(result.outcome)).not.toBe(canonicalOutcome(expected))
      return [id]
    })
    expect(changed).toEqual(ids.filter((id) => HOLDS[mutation](outcomeOf(expectedOf(id)))))
    expect(changed.length).toBeGreaterThan(20)
  })

  it('leaves the document it was given as it is', () => {
    const expected = outcomeOf(expectedOf(monthEnd))
    const before = canonicalOutcome(expected)
    for (const mutation of MUTATIONS) mutate(expected, mutation)
    expect(canonicalOutcome(expected)).toBe(before)
  })
})

describe('comparison of documents', () => {
  const altered = (change: (copy: { journals: { lines: { amount: string }[] }[]; accounts: object[]; gl: Record<string, string>; day: { state: string } }) => void) => {
    const copy = JSON.parse(JSON.stringify(expectedOf(monthEnd))) as never
    change(copy)
    return compareOutcomes(expectedOf(monthEnd), copy)
  }

  it('says nothing about an equal document of another engine', () => {
    expect(compareOutcomes(expectedOf(monthEnd), { ...expectedOf(monthEnd), engine: { provenance: 'NATIVE', name: 'other' } })).toEqual([])
  })

  it('names a missing journal, a new balance, a swapped order and another day', () => {
    expect(altered(({ journals }) => journals.pop())[0]).toMatchObject({ path: 'journals.J42', actual: undefined })
    expect(altered(({ gl }) => (gl['001/9999/IDR'] = '1.00'))).toEqual([{ path: 'gl.001/9999/IDR', expected: undefined, actual: '1.00' }])
    expect(altered(({ accounts }) => accounts.reverse()).map(({ path }) => path)).toEqual(['accounts.order'])
    expect(altered(({ day }) => (day.state = 'CLOSING'))).toEqual([{ path: 'day.state', expected: expectedOf(monthEnd).day.state, actual: 'CLOSING' }])
  })

  it('does not take a row that appears twice for one row', () => {
    expect(altered(({ accounts }) => accounts.push(accounts[0]!)).length).toBeGreaterThan(0)
  })

  it('compares text, so 1.0 and 1.00 are not the same amount', () => {
    expect(differences('1.00', '1.0')).toHaveLength(1)
    expect(differences('1', 1)).toHaveLength(1)
    expect(differences(null, undefined)).toHaveLength(1)
  })

  it('finds a difference exactly when the canonical text differs', async () => {
    const json = fc.letrec<{ value: Json }>((tie) => ({
      value: fc.oneof({ maxDepth: 3 }, fc.constantFrom('1.00', '2.00', null, true), fc.array(tie('value'), { maxLength: 3 }), fc.dictionary(fc.constantFrom('id', 'label', 'accountNo', 'amount'), tie('value'))),
    })).value
    await fc.assert(
      fc.property(json, json, (left, right) => {
        expect(differences(left, right).length === 0).toBe(canonicalOutcome({ left }) === canonicalOutcome({ left: right }))
        expect(differences(left, left)).toEqual([])
      }),
      { numRuns: 2000 },
    )
  })
})

describe('what a scenario states by hand', () => {
  it('is met by the expected documents', () => {
    for (const id of ids) expect(unmet(scenarioOf(id), outcomeOf(expectedOf(id))), id).toEqual([])
  })

  it('is missed when a step ends in another way or an anchor moves', () => {
    const scenario = scenarioOf(monthEnd)
    const outcome = outcomeOf(expectedOf(monthEnd))
    expect(unmet(scenario, mutate(outcome, 'status')!.outcome).map(({ path }) => path)).toEqual([expect.stringMatching(/^expect\..+\.status$/)])
    expect(unmet({ ...scenario, anchors: { ledger: { '001400000001': '1.00' }, gl: { '001/9999/IDR': '1.00' }, journalCount: 1 } }, outcome).map(({ path }) => path)).toEqual(['anchor.ledger.001400000001', 'anchor.gl.001/9999/IDR', 'anchor.journalCount'])
  })
})

it('rejects a document that breaks the schema', () => {
  expect(violations(expectedOf(monthEnd), schema)).toEqual([])
  expect(violations({ ...expectedOf(monthEnd), gl: { x: '1.5' }, extra: 1 }, schema)).toEqual(['$.gl.x does not match ^-?[0-9]+\\.[0-9]{2}$', '$.extra is not allowed'])
})
