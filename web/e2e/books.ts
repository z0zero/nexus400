import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import type { BankClient } from '../src/data/client'
import type { SimulationEngine } from '../src/engine'
import type { Bank } from './support'

/** Vite resolves the catalogue files the way it does for the application. Node alone would refuse them. */
const resolve = { alias: { '@contracts': fileURLToPath(new URL('../../contracts', import.meta.url)), '@': fileURLToPath(new URL('../src', import.meta.url)) } }

/**
 * Opens a page in a bank that already has a history, for states that take days to reach.
 * The work runs on the engine of the page and arrives the way a reload would bring it back.
 */
export async function openAfter(bank: Bank, userId: string, path: string, work: (client: BankClient, engine: SimulationEngine) => Promise<unknown>): Promise<void> {
  const { module: engines } = await runnerImport<typeof import('../src/engine')>('./src/engine/index.ts', { resolve })
  const { module: clients } = await runnerImport<typeof import('../src/data/sim-client')>('./src/data/sim-client.ts', { resolve })
  const engine = engines.SimulationEngine.fromCoreSeed()
  await work(clients.createSimClient(engine), engine)
  await bank.open('/')
  await bank.page.evaluate(
    (values) => {
      for (const [name, value] of Object.entries(values)) sessionStorage.setItem(`nexus400.${name}`, JSON.stringify({ version: 1, value }))
    },
    { snapshot: engine.snapshot(), user: userId },
  )
  await bank.page.goto(`/#${path}`)
  await bank.page.reload()
  await bank.settled()
}

/** What the demo network does with the next command, set before the page reads it. */
export async function breakNetwork(bank: Bank, condition: 'OFFLINE' | 'LOSE_REQUEST' | 'LOSE_REPLY'): Promise<void> {
  await bank.page.evaluate((value) => sessionStorage.setItem('nexus400.network', JSON.stringify({ version: 1, value })), condition)
  await bank.page.reload()
  await bank.settled()
}
