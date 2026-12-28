import { useCallback, useState } from 'react'
import { useStore } from '@/lib/store'
import { useBank } from './context'
import type { Operation, PayloadOf, StaffChannel } from './contract'
import { checkIntent, createIntentStore, freshIntent, retryIntent, sendIntent, type IntentPhase, type IntentState, type IntentStore } from './intent'

export interface IntentControls extends IntentState {
  /** True while the outcome is open: sending, or sent without a definitive answer. Fields must stay locked. */
  locked: boolean
  send: <O extends Operation>(operation: O, payload: PayloadOf<O>, channel?: StaffChannel) => Promise<IntentPhase>
  retry: () => Promise<IntentPhase>
  check: () => Promise<IntentPhase>
  setPhase: (phase: Extract<IntentPhase, { at: 'DRAFT' | 'REVIEW' }>) => void
  /** Starts over with a new key. Only for a new intent, never to get past an unknown outcome. */
  restart: () => void
}

/** Without a store the intent lives as long as the component, which suits small one-step commands. */
export function useIntent(shared?: IntentStore): IntentControls {
  const { client, cache } = useBank()
  const [own] = useState(() => shared ?? createIntentStore())
  const store = shared ?? own
  const intent = useStore(store)

  const settle = useCallback(
    async (work: Promise<IntentPhase>) => {
      const phase = await work
      if (phase.at === 'DONE' || phase.at === 'CONFLICT') await cache.refresh()
      return phase
    },
    [cache],
  )
  const send = useCallback(<O extends Operation>(operation: O, payload: PayloadOf<O>, channel: StaffChannel = 'TELLER') => settle(sendIntent(store, client, { operation, payload, channel })), [store, client, settle])
  const retry = useCallback(() => settle(retryIntent(store, client)), [store, client, settle])
  const check = useCallback(() => settle(checkIntent(store, client)), [store, client, settle])
  const setPhase = useCallback((phase: IntentPhase) => store.set((current) => ({ ...current, phase })), [store])
  const restart = useCallback(() => store.set(freshIntent()), [store])

  return { ...intent, locked: intent.phase.at === 'SENDING' || intent.phase.at === 'UNKNOWN', send, retry, check, setPhase, restart }
}
