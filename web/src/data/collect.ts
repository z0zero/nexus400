import { useCallback, useSyncExternalStore } from 'react'
import type { BankClient } from './client'
import type { DataOf, ParamsOf, Resource } from './contract'
import { useBank } from './context'
import type { QueryState, ReadResult } from './query'

/** The largest page of the contract. */
const SIZE = 200

type Paged = { [R in Resource]: DataOf<R> extends { items: readonly unknown[]; total: number } ? R : never }[Resource]
type ItemOf<R extends Paged> = DataOf<R> extends { items: readonly (infer Item)[] } ? Item : never

/** Every row behind a filter, page by page, for totals and files that must not stop at the first page. */
export async function readAll<R extends Paged>(client: BankClient, resource: R, params: Omit<ParamsOf<R>, 'page' | 'size'>, signal?: AbortSignal): Promise<ItemOf<R>[]> {
  const rows: ItemOf<R>[] = []
  for (let page = 0; ; page += 1) {
    const { items, total } = (await client.read(resource, { ...params, page, size: SIZE } as unknown as ParamsOf<R>, signal)) as unknown as { items: ItemOf<R>[]; total: number }
    rows.push(...items)
    if (items.length === 0 || rows.length >= total) return rows
  }
}

/**
 * One answer put together from several reads. It lives in the same cache as a single read, so it is refreshed
 * after every command. The loader has to be a function outside the component.
 */
export function useCollected<Params, Result>(name: string, params: Params, load: (client: BankClient, params: Params, signal: AbortSignal) => Promise<Result>, when = true): ReadResult<Result> {
  const { client, cache } = useBank()
  const key = JSON.stringify([`collected ${name}`, params])
  const watch = useCallback(
    (listener: () => void) => {
      if (!when) return () => {}
      const [, input] = JSON.parse(key) as [string, Params]
      return cache.watch(key, (signal) => load(client, input, signal), listener)
    },
    [cache, client, key, load, when],
  )
  const state = useSyncExternalStore(watch, () => cache.read(key)) as QueryState<Result>
  const reload = useCallback(() => cache.fetch(key), [cache, key])
  return { ...(when ? state : { data: undefined, failure: undefined, fetching: false }), reload }
}
