/** The command envelope of contracts/schema/command-result.schema.json and what a caller sends. */
export type CommandStatus = 'POSTED' | 'PENDING_APPROVAL' | 'COMPLETED' | 'REJECTED' | 'FAILED'
export type FaultPoint = 'AFTER_DEBIT' | 'BEFORE_COMMIT' | 'AFTER_OUTGOING_COMMIT'

export interface CommandRequest {
  readonly operation: string
  readonly channel: string
  readonly userId: string
  readonly requestKey: string | null
  readonly payload: Readonly<Record<string, unknown>>
  readonly correlationId?: string
}

export interface CommandError {
  readonly code: string
  readonly symbol: string
  readonly message: string
  readonly field: string | null
  readonly detail: string | null
}

export interface CommandResult {
  readonly status: CommandStatus
  readonly operation: string
  readonly requestKey: string | null
  readonly reference: string | null
  readonly approvalId: string | null
  readonly businessDate: string
  readonly executionMode: 'SIMULATION'
  readonly replayed: boolean
  readonly correlationId: string
  readonly attempts: number
  readonly error: CommandError | null
  readonly result: Readonly<Record<string, unknown>> | null
}
