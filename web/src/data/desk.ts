import { persistentStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import { createIntentStore, freshIntent, type IntentStore } from './intent'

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
