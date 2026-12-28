/** What a handler sees: read-only state, the unit of work that changes it, and who is acting. */
import type { Minor } from './money'
import type { OperationCode, Payloads } from './payloads'
import type { EngineState, FaultPoint, Journal, User } from './types'
import type { UnitOfWork } from './unit-of-work'

export interface CommandContext {
  readonly state: EngineState
  readonly work: UnitOfWork
  readonly operation: string
  /** The maker, also when an approver runs the effect. */
  readonly user: User
  readonly checker: string | null
  readonly channel: string
  readonly requestKey: string | null
  readonly approvalId: string | null
  /** Till of an approved request. Null while the maker acts, who uses the till that is open now. */
  readonly tillId: string | null
  readonly correlationId: string
  readonly now: () => string
  /** Stops the command when a sandbox fault is armed for this point. */
  readonly fault: (point: FaultPoint) => void
}

export interface Effect {
  readonly journal: Journal | null
  readonly result?: Readonly<Record<string, unknown>> | null
  /** Work that must start after the first commit: rail delivery. Returns changes to the result. */
  readonly afterCommit?: () => Readonly<Record<string, unknown>>
}

export interface Prepared {
  readonly originBranch: string
  readonly summary: string
  /** Till the effect moves cash in, kept with a request that needs approval. */
  readonly tillId?: string
  /** Amount compared with role authority. Null when the operation has none. */
  readonly authority: { readonly amount: Minor; readonly currency: string } | null
  /** Decision of an operation with its own approval rule. The amount above still binds the checker. */
  readonly needsSecondPerson?: boolean
  readonly post: () => Effect
}

/** Runs the operation-specific checks and returns the effect without applying it. */
export type Handler<P> = (context: CommandContext, payload: P) => Prepared
export type HandlerTable = { readonly [K in OperationCode]?: Handler<Payloads[K]> }
