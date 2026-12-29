import { clearPersisted, createStore, readPersisted, writePersisted, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceNames, workspaceSlot } from '@/lib/workspace'
import type { Operation } from './contract'
import { isIntent, isOpen, resumeIntent, type IntentStore } from './intent'

/** What a command without a draft of its own is about, such as the release of one hold by one person. */
export interface Matter {
  userId: string
  operation: Operation
  /** Number of the record. Empty where the command concerns the whole bank. */
  record: string
}

export interface OpenOutcome extends Matter {
  store: IntentStore
}

const START = 'outcome.'
const nameOf = ({ userId, operation, record }: Matter): string => `${START}${userId}.${operation}.${record}`

function matterOf(name: string): Matter {
  const [userId = '', operation, ...record] = name.slice(START.length).split('.')
  return { userId, operation: operation as Operation, record: record.join('.') }
}

let open: Store<ReadonlyMap<string, OpenOutcome>> | undefined
onWorkspaceReset(() => open?.set(new Map()))

function createOutcome(matter: Matter): OpenOutcome {
  const name = nameOf(matter)
  const persistence = workspaceSlot(name, isIntent)
  const store: IntentStore = createStore(resumeIntent(readPersisted(persistence)), (value) => {
    if (isOpen(value)) writePersisted(persistence, value)
    else clearPersisted(persistence)
    openOutcomes().set((entries) => {
      const next = new Map(entries)
      if (isOpen(value)) next.set(name, outcome)
      else next.delete(name)
      return next
    })
  })
  const outcome = { ...matter, store }
  return outcome
}

/** Every request whose answer is still missing, by name. Those of an earlier page are found in the storage of the tab. */
export function openOutcomes(): Store<ReadonlyMap<string, OpenOutcome>> {
  return (open ??= createStore<ReadonlyMap<string, OpenOutcome>>(new Map(workspaceNames(START).map((name) => [name, createOutcome(matterOf(name))] as const).filter(([, { store }]) => isOpen(store.get())))))
}

/** Only a request with an open outcome survives its dialog and a reload. Everything else starts over. */
export const outcomeStore = (matter: Matter): IntentStore => (openOutcomes().get().get(nameOf(matter)) ?? createOutcome(matter)).store

/** Requests that a page or dialog shows at the moment. Nobody else has to tell of them. */
export const attended = createStore<ReadonlySet<IntentStore>>(new Set())

/** Returns how to take it back. */
export function attend(store: IntentStore): () => void {
  attended.set((stores) => new Set([...stores, store]))
  return () => attended.set((stores) => new Set([...stores].filter((one) => one !== store)))
}
