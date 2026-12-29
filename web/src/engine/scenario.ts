/** Runs a parity scenario against the simulation. Used by the parity tests and by the live demo page. */
import type { SimulationEngine } from './engine'
import type { ScenarioStepOutcome } from './normalise'
import type { SeedOverrides } from './state'
import type { CommandResult, FaultPoint } from './types'

export interface ScenarioExpectation {
  readonly status?: string
  readonly error?: string
  readonly replayed?: boolean
  readonly counts?: Readonly<Record<string, number>>
}

export interface ScenarioStep {
  readonly id: string
  readonly actor: string
  readonly channel: string
  readonly operation: string
  readonly requestKey: string | null
  readonly payload: Readonly<Record<string, unknown>>
  readonly repeat?: number
  readonly distinctKeys?: boolean
  /** Sandbox fault for this command only, so a repeated step cannot have one. */
  readonly fault?: FaultPoint
  readonly expect: ScenarioExpectation
}

export interface Scenario {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly seedOverrides?: SeedOverrides
  readonly tags: readonly string[]
  readonly steps: readonly ScenarioStep[]
  readonly anchors?: { readonly ledger?: Readonly<Record<string, string>>; readonly gl?: Readonly<Record<string, string>>; readonly journalCount?: number }
}

const PLACEHOLDER = /\$\{([^.}]+)\.([^}]+)\}/g

function lookup(results: ReadonlyMap<string, CommandResult>, stepId: string, path: string): string {
  let value: unknown = results.get(stepId)
  for (const part of path.split('.')) value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[part] : undefined
  if (typeof value !== 'string' && typeof value !== 'number') throw new RangeError(`Step ${stepId} has no ${path}`)
  return String(value)
}

/** Replaces ${step.reference}, ${step.approvalId} and ${step.result.name} in every string. */
function resolve(value: unknown, results: ReadonlyMap<string, CommandResult>): unknown {
  if (typeof value === 'string') return value.replace(PLACEHOLDER, (_, stepId: string, path: string) => lookup(results, stepId, path))
  if (Array.isArray(value)) return value.map((item) => resolve(item, results))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, results)]))
  return value
}

/** Submits every step in order and returns the outcomes that normalisedState needs. */
export function runScenario(engine: SimulationEngine, scenario: Scenario): ScenarioStepOutcome[] {
  const byStep = new Map<string, CommandResult>()
  return scenario.steps.map((step) => {
    const payload = resolve(step.payload, byStep) as Readonly<Record<string, unknown>>
    const journalsBefore = engine.state.journals.length
    if (step.fault && step.repeat !== undefined) throw new RangeError(`Step ${step.id} combines fault and repeat`)
    const results = Array.from({ length: step.repeat ?? 1 }, (_, position) => {
      if (step.fault) engine.setFault(step.fault)
      const result = engine.execute({
        operation: step.operation,
        channel: step.channel,
        userId: step.actor,
        requestKey: step.distinctKeys && step.requestKey !== null ? `${step.requestKey}-${position + 1}` : step.requestKey,
        payload,
      })
      // A command that never reaches the point must not leave the fault to the next one.
      if (step.fault) engine.setFault(null)
      return result
    })
    const last = results.at(-1)
    if (last) byStep.set(step.id, last)
    return { id: step.id, results, repeated: step.repeat !== undefined, journalsBefore, journalsAfter: engine.state.journals.length, auditDate: engine.state.audit.at(-1)?.businessDate ?? null }
  })
}
