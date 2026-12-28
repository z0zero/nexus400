import { createIntentStore, freshIntent, type IntentStore } from '@/data/intent'
import { persistentStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import { EMPTY_DRAFT, type TransferDraft, type TransferField } from './rules'

/** Which interface has the keyboard. It is also the channel under which the transfer is sent. */
export type Era = 'web' | '5250'

export interface View {
  era: Era
  /** Both interfaces side by side. Only used where the window is wide enough. */
  compare: boolean
}

export interface TransferDesk {
  draft: Store<TransferDraft>
  intent: IntentStore
  view: Store<View>
  /** Field in use, so that the other interface can mark its twin. */
  field: Store<TransferField | undefined>
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isDraft = (value: unknown): value is TransferDraft => isRecord(value) && ['from', 'to', 'amount', 'narrative'].every((field) => typeof value[field] === 'string')
const isView = (value: unknown): value is View => isRecord(value) && (value.era === 'web' || value.era === '5250') && typeof value.compare === 'boolean'
const FIELDS: readonly unknown[] = ['from', 'to', 'amount', 'narrative']
const isField = (value: unknown): value is TransferField | undefined => value === undefined || FIELDS.includes(value)

const desks = new Map<string, TransferDesk>()
/** Shared by every user: how someone likes to look at the page says nothing about the transfer. */
let view: Store<View> | undefined
onWorkspaceReset(() => {
  desks.clear()
  view = undefined
})

/**
 * One desk per user. A request key belongs to the person who sent it, so switching the user in the demo
 * must neither show nor retry someone else's transfer.
 */
export function transferDesk(userId: string): TransferDesk {
  view ??= persistentStore<View>(workspaceSlot('transfer.view', isView), { era: 'web', compare: true })
  let desk = desks.get(userId)
  if (!desk) {
    desk = {
      draft: persistentStore(workspaceSlot(`transfer.draft.${userId}`, isDraft), EMPTY_DRAFT),
      intent: createIntentStore(`transfer.intent.${userId}`),
      view,
      field: persistentStore<TransferField | undefined>(workspaceSlot(`transfer.field.${userId}`, isField), undefined),
    }
    desks.set(userId, desk)
  }
  return desk
}

/** Starts a transfer from a customer file. An open outcome stays untouched, because it must be resolved first. */
export function startTransferFrom(userId: string, account: string): void {
  const { draft, intent, field } = transferDesk(userId)
  const { at } = intent.get().phase
  if (at === 'SENDING' || at === 'UNKNOWN') return
  intent.set(freshIntent())
  draft.set({ ...EMPTY_DRAFT, from: account })
  field.set('to')
}
