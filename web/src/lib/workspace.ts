import type { Persistence } from './store'

const PREFIX = 'nexus400.work.'
const listeners = new Set<() => void>()

/** Place for work in progress, such as a draft. It survives a reload and ends with the browser tab or a sandbox reset. */
export const workspaceSlot = <T>(name: string, accepts: (value: unknown) => value is T): Persistence<T> => ({ key: `${PREFIX}${name}`, version: 1, area: 'session', accepts })

/** Names of the places in use that start like this. */
export function workspaceNames(start: string): string[] {
  try {
    return Object.keys(window.sessionStorage).filter((key) => key.startsWith(`${PREFIX}${start}`)).map((key) => key.slice(PREFIX.length))
  } catch {
    return [] // blocked storage kept nothing
  }
}

/** Registers how a page forgets the stores it keeps in memory. */
export function onWorkspaceReset(forget: () => void): void {
  listeners.add(forget)
}

/** After a sandbox reset old drafts and request keys have no meaning. */
export function resetWorkspace(): void {
  try {
    for (const name of workspaceNames('')) window.sessionStorage.removeItem(`${PREFIX}${name}`)
  } catch {
    // blocked storage holds nothing to forget
  }
  for (const forget of listeners) forget()
}
