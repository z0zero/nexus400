import { useEffect, useState } from 'react'
import type { BankClient, CommandSender } from '@/data/client'
import { useBank } from '@/data/context'
import type { CommandChannel, CommandResult, Operation, PayloadOf } from '@/data/contract'
import { createIntentStore, freshIntent, type IntentPhase, type IntentStore } from '@/data/intent'
import { useIntent, type IntentControls } from '@/data/useIntent'
import { useText } from '@/i18n/core'
import { navigate } from '@/lib/router'
import { persistentStore, useStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import type { Problem } from './checks'

/** Work in progress of one person on one kind of command: what was typed and the request key that belongs to it. */
export interface WorkDesk<Draft> {
  empty: Draft
  draft: Store<Draft>
  intent: IntentStore
}

/** Every field of the empty draft is there, with the same kind of value. A list keeps the kind of its rows. */
export function looksLike(empty: unknown, value: unknown): boolean {
  if (Array.isArray(empty)) return Array.isArray(value) && (empty.length === 0 || value.every((row) => looksLike(empty[0], row)))
  if (typeof empty !== 'object' || empty === null) return typeof value === typeof empty
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.entries(empty).every(([field, blank]) => looksLike(blank, (value as Record<string, unknown>)[field]))
}

/**
 * One desk per owner. A request key belongs to the person who sent it, so switching the user in the demo
 * must neither show nor retry someone else's work. An owner can be narrowed to one record, as in 'U-1.300400000004'.
 */
export function workDesks<Draft extends object>(name: string, empty: Draft): (owner: string) => WorkDesk<Draft> {
  const desks = new Map<string, WorkDesk<Draft>>()
  const accepts = (value: unknown): value is Draft => looksLike(empty, value)
  onWorkspaceReset(() => desks.clear())
  return (owner) => {
    let desk = desks.get(owner)
    if (!desk) {
      desk = { empty, draft: persistentStore(workspaceSlot(`${name}.draft.${owner}`, accepts), empty), intent: createIntentStore(`${name}.intent.${owner}`) }
      desks.set(owner, desk)
    }
    return desk
  }
}

/** Fills in a draft from another page, for example the account someone was looking at. An open outcome is left alone, because it must be resolved first. */
export function prepare<Draft extends object>({ empty, draft, intent }: WorkDesk<Draft>, next: Partial<Draft>): void {
  const { at } = intent.get().phase
  if (at === 'SENDING' || at === 'UNKNOWN') return
  intent.set(freshIntent())
  draft.set({ ...empty, ...next })
}

/**
 * The record named in the address, as in /deposits/new?from=301100000017, goes into the draft once per address.
 * Typing another one afterwards is not undone, and an open outcome keeps its own entries.
 */
export function useGiven<Draft extends object>(desk: WorkDesk<Draft>, field: keyof Draft & string, value: string | undefined): void {
  useEffect(() => {
    if (value && desk.draft.get()[field] !== value) prepare(desk, { [field]: value } as Partial<Draft>)
  }, [desk, field, value])
}

export interface DeskControls<Draft> {
  draft: Draft
  intent: IntentControls
  reviewing: boolean
  /** True while the entries belong to a request that is being looked at, sent or finished. */
  readOnly: boolean
  change: (next: Partial<Draft>) => void
  discard: () => void
}

/**
 * The draft and the request of one desk. A finished request is over: its evidence was shown, so coming back means
 * something new. A review that was left goes back to the form, because balances may have changed since.
 */
export function useDesk<Draft extends object>(shared: WorkDesk<Draft>, sender?: CommandSender): DeskControls<Draft> {
  const [desk] = useState(() => {
    const { at } = shared.intent.get().phase
    if (at === 'DONE') {
      shared.intent.set(freshIntent(), queueMicrotask)
      shared.draft.set(shared.empty, queueMicrotask)
    }
    if (at === 'REVIEW') shared.intent.set((intent) => ({ ...intent, phase: { at: 'DRAFT' } }), queueMicrotask)
    return shared
  })
  const draft = useStore(desk.draft)
  const intent = useIntent(desk.intent, sender)
  const { at } = intent.phase
  const reviewing = at === 'REVIEW' || at === 'SENDING'
  // A finished request stays closed until the page after it is there. A second Enter would open it again with a key that has posted.
  const readOnly = intent.locked || reviewing || at === 'DONE'
  return {
    draft,
    intent,
    reviewing,
    readOnly,
    change: (next) => {
      if (readOnly) return
      desk.draft.set((current) => ({ ...current, ...next }))
      if (at === 'CONFLICT') intent.restart()
      else if (at !== 'DRAFT') intent.setPhase({ at: 'DRAFT' })
    },
    discard: () => {
      desk.draft.set(desk.empty)
      intent.restart()
    },
  }
}

interface WorkOptions<Draft, O extends Operation> {
  desk: WorkDesk<Draft>
  operation: O
  payload: (draft: Draft) => PayloadOf<O>
  /** Everything that can be explained at a field. It reads what it needs again, because a balance on the screen can be old. */
  check: (draft: Draft, client: BankClient) => Promise<readonly Problem[]>
  /** Tidies the entries when the form is submitted without leaving the field. */
  tidy?: (draft: Draft) => Draft
  channel?: CommandChannel
  /** Without a sender the person on the screen sends it. */
  sender?: CommandSender
  /** Runs once the bank has posted. */
  onPosted: (result: CommandResult, draft: Draft) => void
  /** Runs when a second person has to decide. Without it the approval page opens. */
  onPending?: (approvalId: string) => void
}

export const openApproval = (approvalId: string): void => navigate(`/approvals/${approvalId}`)
/** The journal of a command that has no receipt of its own. */
export const openJournal = ({ reference }: CommandResult): void => navigate(reference ? `/journal/${reference}` : '/journal')

export interface Work<Draft> extends DeskControls<Draft> {
  operation: Operation
  problems: readonly { field: string; text: string }[]
  /** Counts the reviews, so that the same problem found twice takes the focus twice. */
  attempt: number
  checking: boolean
  sending: boolean
  untouched: boolean
  errorOf: (field: string) => string | undefined
  review: () => Promise<void>
  post: () => Promise<void>
  backToDraft: () => void
  settle: (phase: IntentPhase) => void
}

/** Draft, check, review, send: the same four steps for every command, with one request key from start to end. */
export function useWork<Draft extends object, O extends Operation>({ desk, operation, payload, check, tidy, channel, sender, onPosted, onPending = openApproval }: WorkOptions<Draft, O>): Work<Draft> {
  const text = useText()
  const { client } = useBank()
  const { change: write, discard, ...own } = useDesk(desk, sender)
  const { draft, intent, readOnly } = own
  const [problems, setProblems] = useState<readonly Problem[]>([])
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)

  const change = (next: Partial<Draft>) => {
    if (readOnly) return
    const before = desk.draft.get()
    const named = Object.keys(next) as (keyof Draft & string)[]
    if (named.every((name) => next[name] === before[name])) return // leaving a field reports it too, and must not clear what is wrong with it
    write(next)
    // A list keeps its problems per row, as in lines-3, so changing the list clears them all.
    setProblems((current) => current.filter(({ field, against }) => !named.some((name) => field === name || field.startsWith(`${name}-`) || against?.includes(name))))
  }

  const review = async () => {
    if (checking || readOnly) return
    setChecking(true)
    if (tidy) desk.draft.set(tidy)
    try {
      const found = await check(desk.draft.get(), client)
      setProblems(found)
      setAttempt((count) => count + 1)
      if (found.length === 0) intent.setPhase({ at: 'REVIEW' })
    } catch {
      intent.setPhase({ at: 'REVIEW' }) // nothing could be read again; sending will say why
    } finally {
      setChecking(false)
    }
  }

  const settle = (after: IntentPhase) => {
    if (after.at !== 'DONE') return
    if (after.result.status === 'PENDING_APPROVAL' && after.result.approvalId) onPending(after.result.approvalId)
    else onPosted(after.result, desk.draft.get())
  }

  const texts = problems.map((problem) => ({ field: problem.field, text: text(problem.text) }))
  return {
    ...own,
    operation,
    problems: texts,
    attempt,
    checking,
    sending: intent.phase.at === 'SENDING',
    untouched: JSON.stringify(draft) === JSON.stringify(desk.empty),
    errorOf: (field) => texts.find((problem) => problem.field === field)?.text,
    change,
    review,
    post: async () => {
      if (desk.intent.get().phase.at === 'REVIEW') settle(await intent.send(operation, payload(desk.draft.get()), channel))
    },
    backToDraft: () => intent.setPhase({ at: 'DRAFT' }),
    discard: () => {
      discard()
      setProblems([])
    },
    settle,
  }
}
