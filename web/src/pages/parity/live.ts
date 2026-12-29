import { runScenario, SimulationEngine } from '@/engine'
import { createStore, useStore } from '@/lib/store'
import { compareOutcomes, outcomeOf, unmet, type Difference, type Outcome } from './compare'
import { readContract, type Contract } from './scenarios'

/** What the simulation gave in this tab since it was opened. It is no evidence, so nothing here is kept or sent. */
export interface LiveRun {
  outcome: Outcome
  differences: readonly Difference[]
  /** What the scenario states by hand and the engine did not do. */
  broken: readonly Difference[]
}

/** ERROR means that the run itself did not get to its end. */
export type LiveResult = LiveRun | 'ERROR'

const results = createStore<Readonly<Record<string, LiveResult>>>({})
const progress = createStore<{ done: number; of: number } | undefined>(undefined)

export const useLiveResults = () => useStore(results)
export const useLiveProgress = () => useStore(progress)

export const holds = (result: LiveRun): boolean => result.differences.length === 0 && result.broken.length === 0

/** A bank of its own for every scenario, in the memory of this tab. The bank of the visitor is never touched. */
export function carryOut({ scenario, expected }: Contract): LiveRun {
  const engine = SimulationEngine.fromCoreSeed({ seedOverrides: scenario.seedOverrides })
  const outcome = outcomeOf(engine.normalisedState({ scenario: scenario.id, steps: runScenario(engine, scenario) }))
  return { outcome, differences: compareOutcomes(expected, outcome), broken: unmet(scenario, outcome) }
}

async function runOne(id: string): Promise<LiveResult> {
  try {
    const contract = await readContract(id)
    return contract ? carryOut(contract) : 'ERROR'
  } catch {
    return 'ERROR'
  }
}

const pause = () => new Promise((resolve) => setTimeout(resolve))

/** Runs scenarios one after another and lets the browser draw in between. A second call while one runs does nothing. */
export async function runLive(ids: readonly string[]): Promise<void> {
  if (progress.get()) return
  progress.set({ done: 0, of: ids.length })
  for (const [position, id] of ids.entries()) {
    const result = await runOne(id)
    results.set((all) => ({ ...all, [id]: result }))
    progress.set({ done: position + 1, of: ids.length })
    await pause()
  }
  progress.set(undefined)
}
