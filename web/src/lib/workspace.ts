import type { Persistence } from './store'

const PREFIX = 'nexus400.work.'
const listeners = new Set<() => void>()

/** Place for work in progress, such as a draft. It survives a reload and ends with the browser tab or a sandbox reset. */
export const workspaceSlot = <T>(name: string, accepts: (value: unknown) => value is T): Persistence<T> => ({ key: `${PREFIX}${name}`, version: 1, area: 'session', accepts })

/** Registers how a page forgets the stores it keeps in memory. */
export function onWorkspaceReset(forget: () => void): void {
  listeners.add(forget)
}

/** After a sandbox reset old drafts and request keys have no meaning. */
export function resetWorkspace(): void {
  try {
    const { sessionStorage } = window
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(PREFIX)) sessionStorage.removeItem(key)
  } catch {
    // blocked storage holds nothing to forget
  }
  for (const forget of listeners) forget()
}
