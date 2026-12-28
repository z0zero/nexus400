import { useState } from 'react'
import { persistentStore, useStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import { createIntentStore, freshIntent, type IntentStore } from './intent'
import { useSession } from './session'
import { useIntent, type IntentControls } from './useIntent'

/** Texts and yes or no answers of one form. */
export type Draft = Readonly<Record<string, string | boolean>>

export interface Desk<D extends Draft> {
  draft: Store<D>
  intent: IntentStore
  /** Forgets the draft and takes a new request key. */
  clear: () => void
}

/**
 * Keeps one draft and one request key per user for a form that must survive a reload.
 * A request key belongs to the person who sent it, so switching the user must not show someone else's request.
 */
export function createDesks<D extends Draft>(name: string, empty: D): (userId: string) => Desk<D> {
  const fields = Object.entries(empty)
  const isDraft = (value: unknown): value is D => typeof value === 'object' && value !== null && fields.every(([field, initial]) => typeof (value as Draft)[field] === typeof initial)
  const desks = new Map<string, Desk<D>>()
  onWorkspaceReset(() => desks.clear())
  return (userId) => {
    const known = desks.get(userId)
    if (known) return known
    const draft = persistentStore(workspaceSlot(`${name}.draft.${userId}`, isDraft), empty)
    const intent = createIntentStore(`${name}.intent.${userId}`)
    const desk: Desk<D> = {
      draft,
      intent,
      clear: () => {
        draft.set(empty)
        intent.set(freshIntent())
      },
    }
    desks.set(userId, desk)
    return desk
  }
}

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
