import { useState } from 'react'
import { createStore, useStore } from '@/lib/store'
import type { Experiment, ExperimentId, Observation } from './experiments'

/** What was observed since the page was loaded. ERROR means the experiment itself did not get to its end. */
type Result = Observation | 'ERROR'

const results = createStore<Partial<Record<ExperimentId, Result>>>({})

export const useResults = () => useStore(results)
export const resultOf = (id: ExperimentId): Result | undefined => results.get()[id]

async function carryOut({ id, run }: Experiment): Promise<void> {
  const result = await run().catch((): Result => 'ERROR')
  results.set((all) => ({ ...all, [id]: result }))
}

/** Runs experiments one after another. Each opens its own bank, so their order does not matter. */
export function useRunner(): { running: boolean; run: (experiments: readonly Experiment[]) => Promise<void> } {
  const [running, setRunning] = useState(false)
  return {
    running,
    async run(experiments) {
      setRunning(true)
      for (const experiment of experiments) await carryOut(experiment)
      setRunning(false)
    },
  }
}
