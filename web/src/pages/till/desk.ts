import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { persistentStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import type { Pieces } from '@/ui/DenominationCount'
import { eraStores } from '@/ui/posting/eras'
import { textOf } from '@/ui/posting/payload'
import { workDesks } from '@/ui/posting/useWork'
import { useWaiting } from '@/ui/posting/waiting'
import { EMPTY_CASH, type CashDraft, type CashKind } from './rules'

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
const isNotes = (value: unknown): value is readonly CountedNotes[] => Array.isArray(value) && value.every((entry) => isRecord(entry) && typeof entry.reference === 'string' && isRecord(entry.pieces))

const EMPTY_COUNT: CountDraft = { pieces: {} }
const cash: Record<CashKind, ReturnType<typeof workDesks<CashDraft>>> = { deposit: workDesks('till.deposit', EMPTY_CASH), withdrawal: workDesks('till.withdrawal', EMPTY_CASH) }
export const cashDesk = (kind: CashKind, userId: string) => cash[kind](userId)
export const openingDesk = workDesks<CountDraft>('till.open', EMPTY_COUNT)
/** One count per till, so that counting a colleague's till never mixes with the own one. */
export const closingDesk = workDesks<CountDraft>('till.close', EMPTY_COUNT)

export const cashEras = eraStores('cash')

let notes: Store<readonly CountedNotes[]> | undefined
onWorkspaceReset(() => {
  notes = undefined
})

const KEPT = 20
export const notesStore = () => (notes ??= persistentStore<readonly CountedNotes[]>(workspaceSlot('till.notes', isNotes), []))
export const keepNotes = (entry: CountedNotes): void => notesStore().set((kept) => [entry, ...kept].slice(0, KEPT))

/** Every till session of one person on the business date, oldest first. Two sessions are possible after a closing. */
export function useSessions(owner?: string) {
  const { user } = useSession()
  return useRead('tills', { user: owner ?? user?.userId, size: 100 })
}

/** The closing of this person's till that waits for a second person. A closing without a teller in it is the maker's own. */
export const useWaitingClosing = (owner: string) => useWaiting('TILL_CLOSE', ({ payload, maker }) => (textOf(payload, 'tellerId') || maker) === owner)
