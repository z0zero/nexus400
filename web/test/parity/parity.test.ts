/**
 * Runs every contract scenario in the browser simulation and compares the normalised outcome with
 * the expected document. Writes the measured outcome to test-results/parity/simulation.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { type NormalisedState, type Scenario, type ScenarioStepOutcome, SimulationEngine, runScenario } from '@/engine'
import { comparable, differences } from './compare'
import { type Schema, violations } from './schema'

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
const contracts = at('../../../contracts/')
const output = at('../../test-results/parity/simulation/')
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

const scenarioFolder = `${contracts}fixtures/scenarios/`
const scenarios = existsSync(scenarioFolder) ? readdirSync(scenarioFolder).filter((name) => name.endsWith('.json')).sort().map((name) => readJson<Scenario>(scenarioFolder + name)) : []
const stateSchema = readJson<Schema>(`${contracts}schema/normalised-state.schema.json`)
const resultSchema = readJson<Schema>(`${contracts}schema/command-result.schema.json`)
const summary: string[] = []

// A scenario that stops early writes no document, so results of an earlier run must not stay behind.
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

function unmetExpectations(scenario: Scenario, normalised: NormalisedState, engine: SimulationEngine): string[] {
  const unmet = scenario.steps.flatMap((step, index) => {
    const actual = normalised.steps[index]
    const { status, error, replayed, counts } = step.expect
    const checks: [string, unknown, unknown][] = [
      ['status', status, actual?.status],
      ['error', error, actual?.error],
      ['replayed', replayed, actual?.replayed],
      ['counts', counts && JSON.stringify(Object.entries(counts).sort()), actual?.counts && JSON.stringify(Object.entries(actual.counts).sort())],
    ]
    return checks.filter(([, wanted, got]) => wanted !== undefined && wanted !== got).map(([name, wanted, got]) => `step ${step.id} ${name}: expected ${String(wanted)}, simulation ${String(got)}`)
  })
  const { ledger = {}, gl = {}, journalCount } = scenario.anchors ?? {}
  for (const [accountNo, amount] of Object.entries(ledger)) {
    const actual = engine.state.accounts[accountNo]?.ledgerBalance
    if (actual !== amount) unmet.push(`anchor ledger ${accountNo}: expected ${amount}, simulation ${actual}`)
  }
  for (const [key, amount] of Object.entries(gl)) {
    const actual = normalised.gl[key] ?? '0.00'
    if (actual !== amount) unmet.push(`anchor gl ${key}: expected ${amount}, simulation ${actual}`)
  }
  if (journalCount !== undefined && normalised.journals.length !== journalCount) unmet.push(`anchor journalCount: expected ${journalCount}, simulation ${normalised.journals.length}`)
  return unmet
}

function messages(outcomes: readonly ScenarioStepOutcome[]): string[] {
  return outcomes.flatMap((outcome) => outcome.results.flatMap((result) => violations(JSON.parse(JSON.stringify(result)), resultSchema)))
}

/** A step can depend on an approval that an earlier step did not create. The summary names such a scenario too. */
function stopsWithSummary<T>(id: string, work: () => T): T {
  try {
    return work()
  } catch (error) {
    summary.push(`STOP  ${id} (${error instanceof Error ? error.message : String(error)})`)
    throw error
  }
}

describe('parity of the browser simulation', () => {
  it('finds the contract scenarios', () => expect(scenarios.length).toBeGreaterThan(0))

  it.each(scenarios.map((scenario) => [scenario.id, scenario] as const))('%s', (id, scenario) => {
    const engine = SimulationEngine.fromCoreSeed({ seedOverrides: scenario.seedOverrides })
    const outcomes = stopsWithSummary(id, () => runScenario(engine, scenario))
    const normalised = engine.normalisedState({ scenario: id, steps: outcomes })
    writeFileSync(`${output}${id}.json`, `${JSON.stringify(normalised, null, 2)}\n`)

    const problems = [
      ...messages(outcomes).map((item) => `result envelope: ${item}`),
      ...violations(JSON.parse(JSON.stringify(normalised)), stateSchema).map((item) => `normalised document: ${item}`),
      ...unmetExpectations(scenario, normalised, engine),
      ...differences(comparable(readJson<NormalisedState>(`${contracts}fixtures/expected/${id}.json`)), comparable(normalised)),
    ]
    summary.push(`${problems.length === 0 ? 'MATCH' : 'DIFF '} ${id} (${outcomes.length} steps, ${normalised.journals.length} journals, ${problems.length} differences)`)
    expect(problems.slice(0, 40), `${id} has ${problems.length} differences`).toEqual([])
  })

  afterAll(() => {
    writeFileSync(`${output}summary.txt`, `${summary.join('\n')}\n`)
  })
})
