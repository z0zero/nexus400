import { useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  /** The state changes at once. A component that sets it while it renders passes queueMicrotask, so that other components hear of it afterwards. */
  set(next: T | ((previous: T) => T), announce?: (tell: () => void) => void): void
  subscribe(listener: () => void): () => void
}

/** Smallest useful external store. State is replaced, never mutated. */
export function createStore<T>(initial: T, onChange?: (value: T) => void): Store<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next, announce = (tell) => tell()) {
      const resolved = typeof next === 'function' ? (next as (previous: T) => T)(value) : next
      if (Object.is(resolved, value)) return
      value = resolved
      onChange?.(value)
      announce(() => {
        for (const listener of [...listeners]) listener()
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export interface Persistence<T> {
  key: string
  version: number
  area: 'local' | 'session'
  /** Rejects stored data that no longer fits the current shape. */
  accepts: (value: unknown) => value is T
}

function storageOf(area: 'local' | 'session'): Storage | undefined {
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return undefined // storage can be blocked by the browser; the app still works for the page's lifetime
  }
}

export function readPersisted<T>({ key, version, area, accepts }: Persistence<T>): T | undefined {
  try {
    const raw = storageOf(area)?.getItem(key)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as { version?: unknown; value?: unknown }
    return parsed.version === version && accepts(parsed.value) ? parsed.value : undefined
  } catch {
    return undefined
  }
}

export function writePersisted<T>({ key, version, area }: Persistence<T>, value: T): boolean {
  try {
    const storage = storageOf(area)
    storage?.setItem(key, JSON.stringify({ version, value }))
    return storage !== undefined
  } catch {
    return false
  }
}

/** Whether the browser keeps anything here at all. Some refuse the storage itself, others every entry in it. */
export function storageWorks(area: 'local' | 'session'): boolean {
  const probe = 'nexus400.probe'
  try {
    const storage = storageOf(area)
    storage?.setItem(probe, '1')
    storage?.removeItem(probe)
    return storage !== undefined
  } catch {
    return false
  }
}

/** True when something is stored under the key, usable or not. */
export function isStored({ area, key }: Pick<Persistence<unknown>, 'area' | 'key'>): boolean {
  try {
    return (storageOf(area)?.getItem(key) ?? null) !== null
  } catch {
    return false
  }
}

export function clearPersisted({ area, key }: Pick<Persistence<unknown>, 'area' | 'key'>): void {
  try {
    storageOf(area)?.removeItem(key)
  } catch {
    // nothing was stored
  }
}

export function persistentStore<T>(persistence: Persistence<T>, initial: T): Store<T> {
  return createStore(readPersisted(persistence) ?? initial, (value) => writePersisted(persistence, value))
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get)
}
