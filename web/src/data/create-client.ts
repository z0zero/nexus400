import type { BankClient } from './client'

/** The engine is chosen when the site is built and never swapped at run time, so a failing server stays visible. */
export async function createClient(): Promise<BankClient> {
  if (import.meta.env.VITE_NEXUS_MODE === 'reference') {
    const { createHttpClient } = await import('./http-client')
    return createHttpClient({ baseUrl: import.meta.env.VITE_NEXUS_API ?? '' })
  }
  const { createSimClient } = await import('./sim-client')
  return createSimClient()
}
