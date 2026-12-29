import { useCallback, useState, useSyncExternalStore } from 'react'
import { ClientFailure, type BankClient, type FailureKind } from './client'
import type { DataOf, ParamsOf, Resource } from './contract'
import { useBank } from './context'

export interface QueryState<T> {
  readonly data: T | undefined
  readonly failure: ClientFailure | undefined
  readonly fetching: boolean
}

interface Entry {
  state: QueryState<unknown>
  load: (signal: AbortSignal) => Promise<unknown>
  listeners: Set<() => void>
  running: AbortController | undefined
  stale: boolean
}

const WAITING: QueryState<never> = { data: undefined, failure: undefined, fetching: true }
const UNANSWERED: ReadonlySet<FailureKind> = new Set(['OFFLINE', 'NO_REPLY', 'UNUSABLE'])
const IDLE: QueryState<never> = { data: undefined, failure: undefined, fetching: false }

/**
 * One entry per resource and parameters. After any command every visible query is read again. Other people work in the same bank, so
 * an answer nobody looks at any more is old: whoever comes back to it sees it at once, and the bank is asked again.
 */
export class QueryCache {
  private readonly entries = new Map<string, Entry>()

  read(key: string): QueryState<unknown> {
    return this.entries.get(key)?.state ?? WAITING
  }

  watch(key: string, load: Entry['load'], listener: () => void): () => void {
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { state: WAITING, load, listeners: new Set(), running: undefined, stale: true }
      this.entries.set(key, entry)
    }
    entry.load = load
    entry.listeners.add(listener)
    if (entry.stale && !entry.running) void this.fetch(key)
    return () => {
      entry.listeners.delete(listener)
      if (entry.listeners.size > 0) return
      entry.stale = true
      entry.running?.abort()
      entry.running = undefined
    }
  }

  async fetch(key: string): Promise<void> {
    const entry = this.entries.get(key)
    if (!entry) return
    entry.running?.abort()
    const controller = new AbortController()
    entry.running = controller
    entry.stale = true
    this.publish(entry, { ...entry.state, fetching: true })
    try {
      const data = await entry.load(controller.signal)
      if (entry.running !== controller) return
      entry.stale = false
      this.publish(entry, { data, failure: undefined, fetching: false })
    } catch (error) {
      if (entry.running !== controller) return
      const failure = error instanceof ClientFailure ? error : new ClientFailure('UNUSABLE', undefined, String(error))
      this.publish(entry, { data: entry.state.data, failure, fetching: false })
    }
    entry.running = undefined
  }

  /** Reads visible queries again and forgets hidden ones. False when one of them got no answer, so that what is on the page may be old. */
  async refresh(): Promise<boolean> {
    const visible: Entry[] = []
    const reads: Promise<void>[] = []
    for (const [key, entry] of this.entries) {
      if (entry.listeners.size > 0) {
        visible.push(entry)
        reads.push(this.fetch(key))
      } else this.entries.delete(key)
    }
    await Promise.all(reads)
    return !visible.some(({ state }) => state.failure && UNANSWERED.has(state.failure.kind))
  }

  /** The same person came back after a break. What was read stays on the pages until it is read again. */
  async renew(): Promise<void> {
    const visible: Promise<void>[] = []
    for (const [key, entry] of this.entries) {
      entry.stale = true
      this.publish(entry, { ...entry.state, failure: undefined })
      if (entry.listeners.size > 0) visible.push(this.fetch(key))
    }
    await Promise.all(visible)
  }

  /** A different user or a reset sandbox must not show anything from before. */
  async restart(): Promise<void> {
    for (const [key, entry] of this.entries) {
      if (entry.listeners.size > 0) this.publish(entry, WAITING)
      else this.entries.delete(key)
    }
    await this.refresh()
  }

  private publish(entry: Entry, state: QueryState<unknown>): void {
    entry.state = state
    for (const listener of [...entry.listeners]) listener()
  }
}

export interface ReadOptions {
  /** Without this the query waits, for example until an account number is complete. */
  when?: boolean
  /** Shows the previous answer while a changed filter or page loads. */
  keepPrevious?: boolean
}

export type ReadResult<T> = QueryState<T> & { reload: () => Promise<void> }

export function useRead<R extends Resource>(resource: R, params: ParamsOf<R>, options: ReadOptions = {}): ReadResult<DataOf<R>> {
  const { client, cache } = useBank()
  const { when = true, keepPrevious = false } = options
  const key = JSON.stringify([resource, params])
  const watch = useCallback(
    (listener: () => void) => {
      if (!when) return () => {}
      const [name, input] = JSON.parse(key) as [R, ParamsOf<R>]
      return cache.watch(key, (signal) => client.read(name, input, signal), listener)
    },
    [cache, client, key, when],
  )
  const state = useSyncExternalStore(watch, () => (when ? cache.read(key) : IDLE)) as QueryState<DataOf<R>>
  const [previous, setPrevious] = useState(state.data)
  if (state.data !== undefined && state.data !== previous) setPrevious(state.data)
  const reload = useCallback(() => cache.fetch(key), [cache, key])
  return { ...state, data: state.data ?? (keepPrevious && when && !state.failure ? previous : undefined), reload }
}

/** Reads once with fresh data, for checks made right before a submit. */
export async function readFresh<R extends Resource>(client: BankClient, resource: R, params: ParamsOf<R>): Promise<DataOf<R> | undefined> {
  try {
    return await client.read(resource, params)
  } catch (error) {
    if (error instanceof ClientFailure && error.kind === 'NOT_FOUND') return undefined
    throw error
  }
}
