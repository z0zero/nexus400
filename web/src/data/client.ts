import type { Store } from '@/lib/store'
import type { CommandChannel, CommandResult, CurrentUser, DataOf, ExecutionMode, Operation, ParamsOf, PayloadOf, Resource } from './contract'

export type FailureKind =
  | 'OFFLINE' // nothing left this browser
  | 'NO_REPLY' // sent, but no usable answer came back
  | 'UNAUTHENTICATED'
  | 'THROTTLED' // too many sign-in attempts from this address
  | 'DENIED'
  | 'NOT_FOUND'
  | 'REFUSED' // the server understood and refused the query
  | 'UNUSABLE' // an answer arrived that is not part of the contract, or that no engine signed

export class ClientFailure extends Error {
  readonly kind: FailureKind
  /** Symbol from the error catalogue, when the server sent one. */
  readonly symbol: string | undefined

  constructor(kind: FailureKind, symbol?: string, detail?: string) {
    super(detail ?? symbol ?? kind)
    this.name = 'ClientFailure'
    this.kind = kind
    this.symbol = symbol
  }
}

/**
 * What is known after sending a command. Only RESULT is definitive.
 * UNKNOWN means it may have posted: the caller keeps the request key and either checks or retries with it.
 */
export type CommandOutcome = { kind: 'RESULT'; result: CommandResult } | { kind: 'UNKNOWN' } | { kind: 'NOT_SENT' }

export interface CommandOptions {
  requestKey: string
  channel: CommandChannel
}

export interface ActingUser {
  userId: string
  name: string
  role: string
  branch: string
}

/** OFFLINE lasts until it is changed. The other conditions hit the next command and then clear themselves. */
export type NetworkCondition = 'NORMAL' | 'OFFLINE' | 'LOSE_REQUEST' | 'LOSE_REPLY'
export type FaultPoint = 'AFTER_DEBIT' | 'BEFORE_COMMIT' | 'AFTER_OUTGOING_COMMIT'

/**
 * SAVED: a reload continues here. NEARLY_FULL: it still does, but not for long. FAILED: a reload loses the latest work.
 * BLOCKED: the browser stores nothing for this site, so every reload starts from the first business day.
 */
export type StorageState = 'SAVED' | 'NEARLY_FULL' | 'FAILED' | 'BLOCKED'

/** The demo has no login. These controls exist only in the simulation. */
export interface DemoControls {
  storage: Store<StorageState>
  /** True when this tab held the bank of another version, which had to be dropped. Whoever tells the visitor clears it. */
  dropped: Store<boolean>
  users(): readonly ActingUser[]
  actAs(userId: string): void
  reset(): Promise<void>
  network(): NetworkCondition
  setNetwork(condition: NetworkCondition): void
  /** Makes the next command stop at this point inside the transaction. Null clears it. */
  setFault(point: FaultPoint | null): void
  /**
   * Sends as another user, while the person at the screen stays who they are.
   * Without a user it is the service identity of the synthetic channels.
   */
  senderAs(userId?: string): CommandSender
}

/** Who works in this tab, or why nobody does. The token itself never leaves the client. */
export type SignInState =
  | { at: 'SIGNED_IN'; userId: string; expiresAt: string }
  /**
   * EXPIRED: the server no longer accepts the session, and the work of its user waits in this tab.
   * ENGINE: another engine answers now. Its books are not the ones the user worked on, so nothing is carried over.
   */
  | { at: 'SIGNED_OUT'; ended?: { why: 'EXPIRED' | 'ENGINE'; userId: string; engine: ExecutionMode } }

export interface LoginControls {
  state: Store<SignInState>
  signIn(userId: string, password: string): Promise<CurrentUser>
  signOut(): void
  /** Replaces all data on the server with the core seed, for everybody who uses it. Only for a sandbox and the right to control it. */
  resetSandbox(): Promise<void>
}

/** Sends commands and finds their stored results, always under one identity. */
export type CommandSender = Pick<BankClient, 'command' | 'storedResult'>

/** SESSION: another person or other books. RENEWED: the same person signed in again and goes on. NETWORK: only the way to the bank changed. */
export type OutsideChange = 'SESSION' | 'RENEWED' | 'NETWORK'

export interface BankClient {
  readonly kind: 'simulation' | 'http'
  /** The engine that gave the last answer. Over HTTP it is unknown until the first one, and it never comes from a setting of this site. */
  engine: Store<ExecutionMode | undefined>
  read<R extends Resource>(resource: R, params: ParamsOf<R>, signal?: AbortSignal): Promise<DataOf<R>>
  command<O extends Operation>(operation: O, payload: PayloadOf<O>, options: CommandOptions): Promise<CommandOutcome>
  /** The stored result of an earlier request of this user, or undefined when nothing definitive is stored. */
  storedResult(requestKey: string): Promise<CommandResult | undefined>
  /** Announces what changed outside a command: who acts on which books, or only the network between them. */
  subscribe(listener: (change: OutsideChange) => void): () => void
  readonly demo?: DemoControls
  readonly login?: LoginControls
}
