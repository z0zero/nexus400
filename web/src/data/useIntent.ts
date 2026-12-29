import { useCallback, useEffect, useState } from 'react'
import { useStore } from '@/lib/store'
import { useBank } from './context'
import { useSession } from './session'
import type { CommandSender } from './client'
import type { CommandChannel, Operation, PayloadOf } from './contract'
import { checkIntent, createIntentStore, freshIntent, isOpen, retryIntent, sendIntent, type IntentPhase, type IntentState, type IntentStore } from './intent'
import { attend, outcomeStore } from './outcomes'

export interface IntentControls extends IntentState {
  /** True while the outcome is open: sending, or sent without a definitive answer. Fields must stay locked. */
  locked: boolean
  /** True while the request on the way, or just answered, is older than the fields on the screen, which then know nothing about it. */
  resumed?: boolean
  send: <O extends Operation>(operation: O, payload: PayloadOf<O>, channel?: CommandChannel) => Promise<IntentPhase>
  retry: () => Promise<IntentPhase>
  check: () => Promise<IntentPhase>
  setPhase: (phase: Extract<IntentPhase, { at: 'DRAFT' | 'REVIEW' }>) => void
  /** Starts over with a new key. Only for a new intent, never to get past an unknown outcome. */
  restart: () => void
}

/**
 * Without a store the intent lives as long as the component. A command on a record uses useRecordIntent instead.
 * Without a sender the person on the screen sends it.
 */
export function useIntent(shared?: IntentStore, sender?: CommandSender): IntentControls {
  const { client, cache } = useBank()
  const origin = sender ?? client
  const [own] = useState(() => shared ?? createIntentStore())
  const store = shared ?? own
  const intent = useStore(store)

  const settle = useCallback(
    async (work: Promise<IntentPhase>) => {
      const phase = await work
      // A refusal can rest on something that changed since the page was read, such as a balance that somebody else has spent.
      if (phase.at === 'DONE' || phase.at === 'CONFLICT' || phase.at === 'REJECTED') await cache.refresh()
      // Whoever does not know the outcome looks for it in the books. A bank that does not answer must not hold up the news of that.
      if (phase.at === 'UNKNOWN') void cache.refresh()
      return phase
    },
    [cache],
  )
  const send = useCallback(<O extends Operation>(operation: O, payload: PayloadOf<O>, channel: CommandChannel = 'TELLER') => settle(sendIntent(store, origin, { operation, payload, channel })), [store, origin, settle])
  const retry = useCallback(() => settle(retryIntent(store, origin)), [store, origin, settle])
  const check = useCallback(() => settle(checkIntent(store, origin)), [store, origin, settle])
  const setPhase = useCallback((phase: IntentPhase) => store.set((current) => ({ ...current, phase })), [store])
  const restart = useCallback(() => store.set(freshIntent()), [store])

  return { ...intent, locked: isOpen(intent), send, retry, check, setPhase, restart }
}

/**
 * The record a request was sent about. The books are read again while nobody knows its outcome, and they may contain it already.
 * A form that asks about the state of its record keeps the one it was sent with, or it would turn to the next change by itself.
 */
export function useAsSent<T>(record: T, intent: IntentState): T {
  const open = isOpen(intent) || intent.phase.at === 'DONE'
  const [before, setBefore] = useState(record)
  if (!open && before !== record) setBefore(record)
  return open ? before : record
}

/**
 * For a command that belongs to one record and has no draft: a hold, a decision, a reversal.
 * A page that was reloaded before the answer came finds its request again and never sends a second one by accident.
 */
export function useRecordIntent(operation: Operation, record = ''): IntentControls {
  const { user } = useSession()
  const userId = user?.userId ?? ''
  const [store] = useState(() => outcomeStore({ userId, operation, record }))
  useEffect(() => attend(store), [store])
  const [earlier] = useState(() => (isOpen(store.get()) ? store.get().requestKey : undefined))
  const intent = useIntent(store)
  return { ...intent, resumed: (intent.locked || intent.phase.at === 'DONE') && intent.requestKey === earlier }
}
