import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { createStore, persistentStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import type { Pieces } from '@/ui/DenominationCount'
import { workDesks } from '@/ui/posting/useWork'
import { EMPTY_CASH, type CashDraft, type CashKind } from './rules'

/** Which interface has the keyboard. It is also the channel under which cash is posted. */
export type Era = 'web' | '5250'
export interface View {
  era: Era
  compare: boolean
}
interface CountDraft {
  pieces: Pieces
}
/** The notes behind a posted receipt. The journal keeps amounts only, so this lives in the tab. */
export interface CountedNotes {
  reference: string
  pieces: Pieces
  /** Exception a closing with a difference opened. */
  exceptionId?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isView = (value: unknown): value is View => isRecord(value) && (value.era === 'web' || value.era === '5250') && typeof value.compare === 'boolean'
const isNotes = (value: unknown): value is readonly CountedNotes[] => Array.isArray(value) && value.every((entry) => isRecord(entry) && typeof entry.reference === 'string' && isRecord(entry.pieces))

export const EMPTY_COUNT: CountDraft = { pieces: {} }
const cash: Record<CashKind, ReturnType<typeof workDesks<CashDraft>>> = { deposit: workDesks('till.deposit', EMPTY_CASH), withdrawal: workDesks('till.withdrawal', EMPTY_CASH) }
export const cashDesk = (kind: CashKind, userId: string) => cash[kind](userId)
export const openingDesk = workDesks<CountDraft>('till.open', EMPTY_COUNT)
/** One count per till, so that counting a colleague's till never mixes with the own one. */
export const closingDesk = workDesks<CountDraft>('till.close', EMPTY_COUNT)

let shared: { view: Store<View>; notes: Store<readonly CountedNotes[]>; field: Store<string | undefined> } | undefined
onWorkspaceReset(() => {
  shared = undefined
})

/** Shared by every user: how someone likes to look at the page says nothing about the money. */
export function tillView() {
  shared ??= {
    view: persistentStore<View>(workspaceSlot('till.view', isView), { era: 'web', compare: true }),
    notes: persistentStore<readonly CountedNotes[]>(workspaceSlot('till.notes', isNotes), []),
    field: createStore<string | undefined>(undefined),
  }
  return shared
}

const KEPT = 20
export const keepNotes = (entry: CountedNotes): void => tillView().notes.set((notes) => [entry, ...notes].slice(0, KEPT))

/** Every till session of one person on the business date, oldest first. Two sessions are possible after a closing. */
export function useSessions(owner?: string) {
  const { user } = useSession()
  return useRead('tills', { user: owner ?? user?.userId, size: 100 })
}
