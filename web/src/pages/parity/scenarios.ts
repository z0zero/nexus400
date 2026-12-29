import type { NormalisedState, Scenario } from '@/engine'
import type { ScenarioEntry } from './evidence'

const scenarios = import.meta.glob<Scenario>('../../../../contracts/fixtures/scenarios/SC-*.json', { import: 'default' })
const expected = import.meta.glob<NormalisedState>('../../../../contracts/fixtures/expected/SC-*.json', { import: 'default' })
const FIXTURES = '../../../../contracts/fixtures'

export interface Contract {
  scenario: Scenario
  expected: NormalisedState
}

/** The whole name of a scenario. Other pages link to it by its number, such as SC-012. */
export const fullOf = (id: string): string => Object.keys(scenarios).map((path) => path.slice(path.lastIndexOf('/') + 1, -'.json'.length)).find((name) => name === id || shortOf(name) === id) ?? id

/** The scenario and its expected document, or nothing when the contract has none of this name. */
export async function readContract(id: string): Promise<Contract | undefined> {
  const [scenario, document] = await Promise.all([scenarios[`${FIXTURES}/scenarios/${id}.json`]?.(), expected[`${FIXTURES}/expected/${id}.json`]?.()])
  return scenario && document && { scenario, expected: document }
}

/** SC-001-bandung-transfer is called SC-001 everywhere on the page. */
export const shortOf = (id: string): string => id.slice(0, 6)

/** The areas of the page, in the order of a banking day. The first tag of a scenario says where it belongs. */
const TAGS = {
  transfers: ['transfer', 'reversal'],
  cash: ['cash', 'till'],
  accounts: ['accounts', 'customers'],
  payments: ['payments', 'rails'],
  lending: ['term-deposit', 'loan'],
  rates: ['fx', 'parameters'],
  day: ['batch', 'calendar'],
  ledger: ['gl'],
  approvals: ['maker-checker', 'limits', 'channels'],
  repeats: ['idempotency', 'concurrency', 'recovery'],
  checks: ['validation', 'risk'],
} as const

export type AreaName = keyof typeof TAGS
export const AREAS = Object.keys(TAGS) as readonly AreaName[]

/** 'slice' marks the first scenarios that were built. It says nothing about what they do. */
export function areaOf({ tags }: Pick<ScenarioEntry, 'tags'>): AreaName | undefined {
  const first = tags.find((tag) => tag !== 'slice')
  return AREAS.find((area) => (TAGS[area] as readonly (string | undefined)[]).includes(first))
}
