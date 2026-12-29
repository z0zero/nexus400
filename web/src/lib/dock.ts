import { useEffect, useId, useRef } from 'react'
import { createStore, useStore, type Store } from './store'

/** The docked message line and the single primary action of the current page. */
export type Tone = 'info' | 'ok' | 'wait' | 'fail' | 'unknown'

export interface Message {
  text: string
  tone?: Tone
  /** Catalogue identifier such as NXB1106, shown like a 5250 message identifier. */
  code?: string
}

export interface PrimaryAction {
  label: string
  /** Submits this form, which also makes Enter work from every field. */
  form?: string
  run?: () => void
  busy?: boolean
}

interface Owned<T> {
  owner: string
  value: T
}

const pageMessage = createStore<Owned<Message> | undefined>(undefined)
const notice = createStore<Message | undefined>(undefined)
const primary = createStore<Owned<PrimaryAction> | undefined>(undefined)

const release = <T>(store: Store<Owned<T> | undefined>, owner: string) => store.set((current) => (current?.owner === owner ? undefined : current))

/** Declares the resting message of the page. It follows the language and replaces any earlier notice. */
export function usePageMessage(message: Message | undefined): void {
  const owner = useId()
  const text = message?.text
  const tone = message?.tone
  const code = message?.code
  useEffect(() => {
    notice.set(undefined)
    if (text === undefined) release(pageMessage, owner)
    else pageMessage.set({ owner, value: { text, tone, code } })
  }, [owner, text, tone, code])
  useEffect(() => () => release(pageMessage, owner), [owner])
}

/** Shows a one-off message until the page changes its own message. */
export const say = (message: Message | undefined): void => notice.set(message)

/** Does work, then says how it went, unless the page has something new to say because of it. */
export async function sayAfter<T>(work: () => Promise<T>, message: (result: T) => Message): Promise<void> {
  const before = pageMessage.get()
  const result = await work()
  if (pageMessage.get() === before) say(message(result))
}

export function useDockMessage(): Message | undefined {
  const own = useStore(pageMessage)?.value
  return useStore(notice) ?? own
}

export function usePrimaryAction(action: PrimaryAction | undefined): void {
  const owner = useId()
  const latest = useRef(action)
  useEffect(() => {
    latest.current = action
  })
  const label = action?.label
  const form = action?.form
  const busy = action?.busy
  useEffect(() => {
    if (label === undefined) release(primary, owner)
    else primary.set({ owner, value: { label, form, busy, run: () => latest.current?.run?.() } })
  }, [owner, label, form, busy])
  useEffect(() => () => release(primary, owner), [owner])
}

export const usePrimary = (): PrimaryAction | undefined => useStore(primary)?.value
