/** The parity check is only worth something if it notices differences. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { NormalisedState } from '@/engine'
import { comparable, differences } from './compare'
import { type Schema, violations } from './schema'

const contracts = fileURLToPath(new URL('../../../contracts/', import.meta.url))
const load = (): NormalisedState => JSON.parse(readFileSync(`${contracts}fixtures/expected/SC-012-month-end.json`, 'utf8')) as NormalisedState
const schema = JSON.parse(readFileSync(`${contracts}schema/normalised-state.schema.json`, 'utf8')) as Schema

function altered(change: (copy: Record<string, never>) => void): string[] {
  const copy = JSON.parse(JSON.stringify(load())) as Record<string, never>
  change(copy)
  return differences(comparable(load()), comparable(copy as unknown as NormalisedState))
}

describe('comparison of normalised documents', () => {
  it('accepts an equal document and ignores engine and line order', () => {
    expect(altered((copy) => {
      Object.assign(copy, { engine: { provenance: 'SIMULATION', name: 'other' } })
      const journals = (copy as unknown as { journals: { lines: unknown[] }[] }).journals
      journals.forEach((journal) => journal.lines.reverse())
    })).toEqual([])
  })

  it.each([
    ['a balance', (copy: never) => Object.assign((copy as { accounts: object[] }).accounts[0] as object, { ledger: '1.00' }), /^accounts\[0\]\.ledger: expected "12513315\.00", simulation "1\.00"$/],
    ['a journal amount', (copy: never) => Object.assign((copy as { journals: { lines: object[] }[] }).journals[3]?.lines[0] as object, { amount: '9.99' }), /^journals\[3\]\.lines/],
    ['a missing journal', (copy: never) => (copy as { journals: object[] }).journals.pop(), /^journals\[41\]: expected .*, simulation undefined$/],
    ['a GL row', (copy: never) => Object.assign((copy as { gl: object }).gl, { '001/9999/IDR': '1.00' }), /^gl\.001\/9999\/IDR: expected undefined/],
    ['the day state', (copy: never) => Object.assign((copy as { day: object }).day, { state: 'OPEN' }), /^day\.state/],
  ])('reports %s', (_, change, message) => {
    const found = altered(change as (copy: Record<string, never>) => void)
    expect(found.length).toBeGreaterThan(0)
    expect(found[0]).toMatch(message)
  })

  it('rejects a document that breaks the schema', () => {
    expect(violations(load(), schema)).toEqual([])
    expect(violations({ ...load(), gl: { x: '1.5' }, extra: 1 }, schema)).toEqual(['$.gl.x does not match ^-?[0-9]+\\.[0-9]{2}$', '$.extra is not allowed'])
  })
})
