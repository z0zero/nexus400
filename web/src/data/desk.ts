import { useState } from 'react'
import { navigate } from '@/lib/router'
import { persistentStore, useStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import { createIntentStore, freshIntent, type IntentPhase, type IntentStore } from './intent'
import { useSession } from './session'
import { useIntent } from './useIntent'

interface Desk<Draft> {
  draft: Store<Draft>
  intent: IntentStore
}

/** Where one kind of command is prepared. Drafts and request keys survive a reload and never pass to another user. */
export interface DeskOf<Draft> {
  empty: Draft
  /** subject separates the drafts for different records, for example one per loan. */
  open: (userId: string, subject?: string) => Desk<Draft>
}

export function desks<Draft>(name: string, empty: Draft, accepts: (value: unknown) => value is Draft): DeskOf<Draft> {
  const opened = new Map<string, Desk<Draft>>()
  onWorkspaceReset(() => opened.clear())
  return {
    empty,
    open(userId, subject) {
      const id = [name, userId, subject].filter(Boolean).join('.')
      let desk = opened.get(id)
      if (!desk) {
        desk = { draft: persistentStore(workspaceSlot(`${id}.draft`, accepts), empty), intent: createIntentStore(`${id}.intent`) }
        opened.set(id, desk)
      }
      return desk
    },
  }
}

/** One draft, one request key. A finished request is over: coming back starts a new one. */
export function useDesk<Draft extends object>(of: DeskOf<Draft>, subject?: string) {
  const { user } = useSession()
  const [desk] = useState(() => {
    const own = of.open(user?.userId ?? '', subject)
    if (own.intent.get().phase.at === 'DONE') {
      own.intent.set(freshIntent())
      own.draft.set(of.empty)
    }
    return own
  })
  const draft = useStore(desk.draft)
  const intent = useIntent(desk.intent)
  const { at } = intent.phase
  const reviewing = at === 'REVIEW' || at === 'SENDING'
  return {
    draft,
    intent,
    reviewing,
    /** While a request is open or under review its fields must show what was sent. */
    readOnly: intent.locked || reviewing,
    change: (next: Partial<Draft>) => {
      if (intent.locked || reviewing) return
      desk.draft.set((current) => ({ ...current, ...next }))
      if (at === 'CONFLICT') intent.restart()
      else if (at !== 'DRAFT') intent.setPhase({ at: 'DRAFT' })
    },
    clear: () => {
      desk.draft.set(of.empty)
      intent.restart()
    },
  }
}

/** Shows the evidence of an accepted command: its approval request, or the journal it posted. */
export function showResult(phase: IntentPhase): void {
  if (phase.at !== 'DONE') return
  const { approvalId, reference } = phase.result
  if (approvalId && !reference) navigate(`/approvals/${approvalId}`)
  else if (reference) navigate(`/journal/${reference}`)
}
