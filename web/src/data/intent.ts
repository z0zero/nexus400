import type { CommandOutcome, CommandSender } from './client'
import type { CommandChannel, CommandError, CommandResult, Operation, Payload, PayloadOf } from './contract'
import { clearPersisted, createStore, readPersisted, writePersisted, type Store } from '@/lib/store'
import { workspaceSlot } from '@/lib/workspace'

/**
 * One intent is one thing a person wants to happen once. It owns the request key.
 * The key stays the same until a definitive result, and an unknown outcome is never treated as a failure.
 */
export type IntentPhase =
  | { at: 'DRAFT' }
  | { at: 'REVIEW' }
  | { at: 'SENDING' }
  | { at: 'DONE'; result: CommandResult }
  | { at: 'REJECTED'; error: CommandError }
  | { at: 'FAILED'; error: CommandError }
  | { at: 'CONFLICT' }
  | { at: 'OFFLINE' }
  /**
   * checked: the bank was asked and has no result for this key. Only then may the request be sent again.
   * unreachable: the check itself got no answer, so nothing new is known.
   * refusal: symbol of an answer that spoke only about the repetition, not about the first request.
   */
  | { at: 'UNKNOWN'; checked: boolean; unreachable?: boolean; refusal?: string }

export interface SentRequest {
  operation: Operation
  channel: CommandChannel
  payload: Payload
}

export interface IntentState {
  requestKey: string
  /** What was last sent with this key. A retry repeats exactly this, channel included. */
  sent: SentRequest | undefined
  phase: IntentPhase
}

export type IntentStore = Store<IntentState>

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,64}$/

export function newRequestKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return `web-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export const freshIntent = (): IntentState => ({ requestKey: newRequestKey(), sent: undefined, phase: { at: 'DRAFT' } })

const isIntent = (value: unknown): value is IntentState => {
  const intent = value as IntentState | undefined
  return typeof intent?.requestKey === 'string' && KEY_PATTERN.test(intent.requestKey) && typeof intent.phase?.at === 'string'
}

/** A page that was reloaded while sending cannot know the outcome, so it must not pretend to. */
export function resumeIntent(stored: IntentState | undefined): IntentState {
  if (!stored) return freshIntent()
  return stored.phase.at === 'SENDING' ? { ...stored, phase: { at: 'UNKNOWN', checked: false } } : stored
}

export function createIntentStore(name?: string): IntentStore {
  if (!name) return createStore(freshIntent())
  const persistence = workspaceSlot(name, isIntent)
  return createStore(resumeIntent(readPersisted(persistence)), (value) => writePersisted(persistence, value))
}

/** True while nobody can say what the bank did: sending, or sent without a definitive answer. */
export const isOpen = ({ phase }: IntentState): boolean => phase.at === 'SENDING' || phase.at === 'UNKNOWN'

/** For a command without a draft of its own. Only a request with an open outcome survives a reload, everything else starts over. */
export function createOutcomeStore(name: string): IntentStore {
  const persistence = workspaceSlot(name, isIntent)
  return createStore(resumeIntent(readPersisted(persistence)), (value) => (isOpen(value) ? writePersisted(persistence, value) : clearPersisted(persistence)))
}

const sameRequest = (left: SentRequest, right: SentRequest): boolean => JSON.stringify(left) === JSON.stringify(right)

export function phaseAfter(outcome: CommandOutcome): IntentPhase {
  if (outcome.kind === 'NOT_SENT') return { at: 'OFFLINE' }
  if (outcome.kind === 'UNKNOWN') return { at: 'UNKNOWN', checked: false }
  const { result } = outcome
  if (result.status !== 'REJECTED' && result.status !== 'FAILED') return { at: 'DONE', result }
  const error = result.error ?? { code: 'NXB9999', symbol: 'INTERNAL_ERROR', message: '' }
  if (error.symbol === 'IDEMPOTENCY_KEY_REUSED') return { at: 'CONFLICT' }
  return { at: result.status, error }
}

/**
 * A repetition can be turned away before the bank looks at its key: by a session that ended, or by a server that has no database or
 * that still waits for the first request. None of this says what became of the first one. SPEC section 4 looks up the key before
 * every rule of the operation, so a refusal by such a rule proves that nothing was stored, and so do these two failures.
 */
const FAILED_AFTER_LOOKUP: readonly string[] = ['BATCH_STEP_FAILED', 'FAULT_INJECTED']
const REFUSED_BEFORE_LOOKUP: readonly string[] = ['UNAUTHENTICATED', 'FORBIDDEN']
const speaksOnlyOfTheRepetition = (phase: IntentPhase): phase is Extract<IntentPhase, { error: CommandError }> =>
  (phase.at === 'FAILED' && !FAILED_AFTER_LOOKUP.includes(phase.error.symbol)) || (phase.at === 'REJECTED' && REFUSED_BEFORE_LOOKUP.includes(phase.error.symbol))

function afterRepetition(outcome: CommandOutcome): IntentPhase {
  if (outcome.kind === 'NOT_SENT') return { at: 'UNKNOWN', checked: false, unreachable: true }
  const phase = phaseAfter(outcome)
  return speaksOnlyOfTheRepetition(phase) ? { at: 'UNKNOWN', checked: false, refusal: phase.error.symbol } : phase
}

async function dispatch(store: IntentStore, sender: CommandSender): Promise<IntentPhase> {
  const { requestKey, sent, phase: before } = store.get()
  if (!sent) throw new Error('Nothing to send')
  store.set((intent) => ({ ...intent, phase: { at: 'SENDING' } }))
  const outcome = await sender.command(sent.operation, sent.payload as PayloadOf<Operation>, { requestKey, channel: sent.channel })
  const phase = before.at === 'UNKNOWN' ? afterRepetition(outcome) : phaseAfter(outcome)
  store.set((intent) => (intent.requestKey === requestKey ? { ...intent, phase } : intent))
  return phase
}

/** Sends the request. A second press while sending does nothing. A changed request after a refusal gets a new key. */
export async function sendIntent(store: IntentStore, sender: CommandSender, request: SentRequest): Promise<IntentPhase> {
  const { phase, sent } = store.get()
  if (phase.at === 'SENDING' || phase.at === 'DONE') return phase
  if (phase.at === 'UNKNOWN') throw new Error('Resolve the unknown outcome before sending something else')
  const changed = sent !== undefined && !sameRequest(sent, request)
  store.set((intent) => ({ ...intent, requestKey: changed ? newRequestKey() : intent.requestKey, sent: request }))
  return dispatch(store, sender)
}

/** Repeats the last request with the same key, payload and channel. While its outcome is open, the bank is asked for it first. */
export async function retryIntent(store: IntentStore, sender: CommandSender): Promise<IntentPhase> {
  const { phase } = store.get()
  if (phase.at === 'UNKNOWN' && !phase.checked) return checkIntent(store, sender)
  return phase.at === 'SENDING' || phase.at === 'DONE' ? phase : dispatch(store, sender)
}

/** Looks for a stored result without sending anything. */
export async function checkIntent(store: IntentStore, sender: CommandSender): Promise<IntentPhase> {
  const { requestKey } = store.get()
  const phase = await sender.storedResult(requestKey).then(
    (result): IntentPhase => (result ? phaseAfter({ kind: 'RESULT', result }) : { at: 'UNKNOWN', checked: true }),
    (): IntentPhase => ({ at: 'UNKNOWN', checked: false, unreachable: true }),
  )
  store.set((intent) => (intent.requestKey === requestKey ? { ...intent, phase } : intent))
  return phase
}
