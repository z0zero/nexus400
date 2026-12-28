import { useState } from 'react'
import { useStore } from '@/lib/store'
import type { Desk, Draft } from './desk'
import { useSession } from './session'
import { useIntent, type IntentControls } from './useIntent'

export interface DeskControls<D extends Draft> {
  draft: D
  intent: IntentControls
  /** Changes some fields. Does nothing while a request is on its way or its outcome is unknown. */
  change: (next: Partial<D>) => void
  /** Forgets the draft and takes a new request key. */
  clear: () => void
}

/**
 * The form of the current user. A finished request is cleared on the next visit, because its result was shown.
 * A review that was left open goes back to the form, because balances may have changed since.
 */
export function useDesk<D extends Draft>(deskOf: (userId: string) => Desk<D>): DeskControls<D> {
  const { user } = useSession()
  const [desk] = useState(() => {
    const own = deskOf(user?.userId ?? '')
    const { at } = own.intent.get().phase
    if (at === 'DONE') own.clear()
    if (at === 'REVIEW') own.intent.set((current) => ({ ...current, phase: { at: 'DRAFT' } }))
    return own
  })
  const draft = useStore(desk.draft)
  const intent = useIntent(desk.intent)
  const change = (next: Partial<D>) => {
    if (intent.locked) return
    desk.draft.set((current) => ({ ...current, ...next }))
    if (intent.phase.at === 'CONFLICT') intent.restart()
    else if (intent.phase.at !== 'DRAFT') intent.setPhase({ at: 'DRAFT' })
  }
  return { draft, intent, change, clear: desk.clear }
}
