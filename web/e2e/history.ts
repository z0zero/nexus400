import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import type { SimulationEngine } from '../src/engine'
import type { Bank } from './support'

export type Run = (userId: string, operation: string, payload: Record<string, unknown>, channel?: string) => ReturnType<SimulationEngine['execute']>

/** Vite resolves the catalogue files the way it does for the application. Node alone would refuse them. */
const resolve = { alias: { '@contracts': fileURLToPath(new URL('../../contracts', import.meta.url)), '@': fileURLToPath(new URL('../src', import.meta.url)) } }
const engineModule = () => runnerImport<typeof import('../src/engine')>('./src/engine/index.ts', { resolve }).then(({ module }) => module)

/**
 * Starts the tab with work that is already done, for states that take many steps to reach.
 * The work runs on the same engine as the page and arrives the way a reload would bring it back.
 * A network condition applies to the first command sent from the page.
 */
export async function startAfter(bank: Bank, userId: string, path: string, work: (run: Run) => void, network?: 'LOSE_REQUEST' | 'LOSE_REPLY'): Promise<void> {
  const engine = (await engineModule()).SimulationEngine.fromCoreSeed()
  let count = 0
  work((by, operation, payload, channel = 'TELLER') => {
    count += 1
    return engine.execute({ operation, channel, userId: by, requestKey: `history-${String(count).padStart(4, '0')}`, payload } as Parameters<SimulationEngine['execute']>[0])
  })
  const stored = { snapshot: engine.snapshot(), user: userId, ...(network && { network }) }
  await bank.open('/')
  await bank.page.evaluate((values) => {
    for (const [name, value] of Object.entries(values)) sessionStorage.setItem(`nexus400.${name}`, JSON.stringify({ version: 1, value }))
  }, stored)
  await bank.page.goto(`/#${path}`)
  await bank.page.reload()
  await bank.settled()
}

/** The seeded till of the default teller, counted without a difference, so that end of day can start. */
export const closeTill = (run: Run) => run('TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
