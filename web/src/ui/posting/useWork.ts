import { useState } from 'react'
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
  draft: Store<Draft>
  intent: IntentStore
}

/** Every field of the empty draft is there, with the same kind of value. */
const looksLike =
  <Draft extends object>(empty: Draft) =>
  (value: unknown): value is Draft =>
    typeof value === 'object' && value !== null && Object.entries(empty).every(([field, blank]) => typeof (value as Record<string, unknown>)[field] === typeof blank && Array.isArray((value as Record<string, unknown>)[field]) === Array.isArray(blank))

/**
 * One desk per owner. A request key belongs to the person who sent it, so switching the user in the demo
 * must neither show nor retry someone else's work.
 */
export function workDesks<Draft extends object>(name: string, empty: Draft): (owner: string) => WorkDesk<Draft> {
  const desks = new Map<string, WorkDesk<Draft>>()
  onWorkspaceReset(() => desks.clear())
  return (owner) => {
    let desk = desks.get(owner)
    if (!desk) {
      desk = { draft: persistentStore(workspaceSlot(`${name}.draft.${owner}`, looksLike(empty)), empty), intent: createIntentStore(`${name}.intent.${owner}`) }
      desks.set(owner, desk)
    }
    return desk
  }
}

interface WorkOptions<Draft, O extends Operation> {
  desk: WorkDesk<Draft>
  empty: Draft
  operation: O
  payload: (draft: Draft) => PayloadOf<O>
  /** Everything that can be explained at a field. It reads what it needs again, because a balance on the screen can be old. */
  check: (draft: Draft, client: BankClient) => Promise<readonly Problem[]>
  /** Tidies the entries when the form is submitted without leaving the field. */
  tidy?: (draft: Draft) => Draft
  channel?: CommandChannel
  /** Without a sender the person on the screen sends it. */
  sender?: CommandSender
  /** Runs once the bank has posted. A request that waits for approval opens its approval page instead. */
  onPosted: (result: CommandResult, draft: Draft) => void
}

export interface Work<Draft> {
  draft: Draft
  intent: IntentControls
  problems: readonly { field: string; text: string }[]
  /** Counts the reviews, so that the same problem found twice takes the focus twice. */
  attempt: number
  checking: boolean
  reviewing: boolean
  sending: boolean
  /** True while the entries belong to a request that is being looked at or sent. */
  readOnly: boolean
  untouched: boolean
  errorOf: (field: string) => string | undefined
  change: (next: Partial<Draft>) => void
  review: () => Promise<void>
  post: () => Promise<void>
  backToDraft: () => void
  discard: () => void
  settle: (phase: IntentPhase) => void
}

/** Draft, check, review, send: the same four steps for every command, with one request key from start to end. */
export function useWork<Draft extends object, O extends Operation>({ desk: shared, empty, operation, payload, check, tidy, channel, sender, onPosted }: WorkOptions<Draft, O>): Work<Draft> {
  const text = useText()
  const { client } = useBank()
  const [desk] = useState(() => {
    if (shared.intent.get().phase.at === 'DONE') {
      shared.intent.set(freshIntent()) // its receipt was shown; coming back means something new
      shared.draft.set(empty)
    }
    return shared
  })
  const draft = useStore(desk.draft)
  const intent = useIntent(desk.intent, sender)
  const [problems, setProblems] = useState<readonly Problem[]>([])
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)
  const phase = intent.phase.at
  const reviewing = phase === 'REVIEW' || phase === 'SENDING'

  const change = (next: Partial<Draft>) => {
    if (intent.locked || reviewing) return
    const before = desk.draft.get()
    const changed = (Object.keys(next) as (keyof Draft & string)[]).filter((name) => next[name] !== before[name])
    if (changed.length === 0) return // leaving a field reports it too, and must not clear what is wrong with it
    desk.draft.set((current) => ({ ...current, ...next }))
    // A list keeps its problems per row, as in lines-3, so changing the list clears them all.
    setProblems((current) => current.filter(({ field }) => !changed.some((name) => field === name || field.startsWith(`${name}-`))))
    if (phase === 'CONFLICT') intent.restart()
    else if (phase !== 'DRAFT') intent.setPhase({ at: 'DRAFT' })
  }

  const review = async () => {
    if (checking || intent.locked || reviewing) return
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
    if (after.result.status === 'PENDING_APPROVAL' && after.result.approvalId) navigate(`/approvals/${after.result.approvalId}`)
    else onPosted(after.result, desk.draft.get())
  }

  const texts = problems.map((problem) => ({ field: problem.field, text: text(problem.text) }))
  return {
    draft,
    intent,
    problems: texts,
    attempt,
    checking,
    reviewing,
    sending: phase === 'SENDING',
    readOnly: intent.locked || reviewing,
    untouched: JSON.stringify(draft) === JSON.stringify(empty),
    errorOf: (field) => texts.find((problem) => problem.field === field)?.text,
    change,
    review,
    post: async () => {
      if (desk.intent.get().phase.at === 'REVIEW') settle(await intent.send(operation, payload(desk.draft.get()), channel))
    },
    backToDraft: () => intent.setPhase({ at: 'DRAFT' }),
    discard: () => {
      desk.draft.set(empty)
      intent.restart()
      setProblems([])
    },
    settle,
  }
}
