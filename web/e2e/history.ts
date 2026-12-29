import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import type { BankClient } from '../src/data/client'
import type { SimulationEngine } from '../src/engine'
import type { Bank } from './support'

/** Sends a command as any user. A refusal is part of a history, so it does not stop the work. */
export type Run = (userId: string, operation: string, payload: Record<string, unknown>, channel?: string) => ReturnType<SimulationEngine['execute']>

export interface History {
  /** For work that goes on with an earlier answer, written as in the unit tests. */
  client: BankClient
  /** For work that is a list of commands. */
  run: Run
  engine: SimulationEngine
}

/** Vite resolves the catalogue files the way it does for the application. Node alone would refuse them. */
export const resolve = { alias: { '@contracts': fileURLToPath(new URL('../../contracts', import.meta.url)), '@': fileURLToPath(new URL('../src', import.meta.url)) } }

/**
 * Opens a page in a bank that already has a history, for states that take many steps to reach.
 * The work runs on the engine of the page and arrives the way a reload would bring it back.
 * A network condition applies to the first command sent from the page.
 */
export async function openAfter(bank: Bank, userId: string, path: string, work: (history: History) => unknown, network?: 'LOSE_REPLY'): Promise<void> {
  const { module: engines } = await runnerImport<typeof import('../src/engine')>('./src/engine/index.ts', { resolve })
  const { module: clients } = await runnerImport<typeof import('../src/data/sim-client')>('./src/data/sim-client.ts', { resolve })
  const engine = engines.SimulationEngine.fromCoreSeed()
  let count = 0
  const run: Run = (by, operation, payload, channel = 'TELLER') => {
    count += 1
    return engine.execute({ operation, channel, userId: by, requestKey: `history-${String(count).padStart(4, '0')}`, payload } as Parameters<SimulationEngine['execute']>[0])
  }
  await work({ client: clients.createSimClient(engine), run, engine })
  await bank.open('/')
  await bank.page.evaluate(
    (values) => {
      for (const [name, value] of Object.entries(values)) sessionStorage.setItem(`nexus400.${name}`, JSON.stringify({ version: 1, value }))
    },
    { snapshot: engine.snapshot(), user: userId, ...(network && { network }) },
  )
  await bank.page.goto(`/#${path}`)
  await bank.page.reload()
  await bank.settled()
}

/** The seeded till of the default teller, counted without a difference, so that end of day can start. */
export const closeTill = ({ run }: Pick<History, 'run'>) => run('TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
