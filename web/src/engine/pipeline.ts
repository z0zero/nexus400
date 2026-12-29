/** The command pipeline of SPEC section 4: eight checks in order, then one atomic posting. */
import { requireKnownStep, runBatch } from './batch/run'
import { appendAudit } from './audit'
import { channels, type OperationDefinition, operations, roleAuthority, roles } from './catalog'
import type { CommandContext, Prepared } from './context'
import { EngineError, errorCatalogue, reject } from './errors'
import { prepareOperation } from './handlers'
import { formatMoney } from './money'
import type { Payloads } from './payloads'
import { sha256 } from './sha256'
import type { CommandRequest, CommandResult, CommandStatus, EngineState, FaultPoint, User } from './types'
import { UnitOfWork } from './unit-of-work'
import { canonicalJson, isReadable, validatePayload } from './validation'

export interface PipelineServices {
  /** Milliseconds since the epoch, for posted timestamps and measured durations. */
  readonly clock: () => number
  readonly newCorrelationId: () => string
  readonly fault: (point: FaultPoint) => void
}

interface Outcome {
  readonly status: CommandStatus
  /** Date the answer belongs to, unless it is the current one of the bank. */
  readonly businessDate?: string
  readonly reference?: string | null
  readonly approvalId?: string | null
  readonly error?: EngineError | null
  readonly result?: Readonly<Record<string, unknown>> | null
}

const REQUEST_KEY = /^[A-Za-z0-9._:-]{8,64}$/
const STAFF_CHANNELS: ReadonlySet<string> = new Set(['TELLER', '5250'])

/** The simulation has no login: an active seeded user stands for a valid session. */
function requireUser(state: EngineState, userId: string): User {
  const user = Object.hasOwn(state.users, userId) ? state.users[userId] : undefined
  return user?.status === 'ACTIVE' ? user : reject('UNAUTHENTICATED')
}

function requirePermission(user: User, request: CommandRequest): OperationDefinition {
  const definition = operations.get(request.operation) ?? reject('VALIDATION_FAILED', { field: 'operation', detail: 'unknown operation' })
  return roles.get(user.role)?.permissions.includes(definition.permission) ? definition : reject('FORBIDDEN', { detail: definition.permission })
}

/** Null for a missing or malformed key, so that no answer and no record repeats one. */
function usableKey({ requestKey }: CommandRequest): string | null {
  return typeof requestKey === 'string' && REQUEST_KEY.test(requestKey) ? requestKey : null
}

function requireKey(request: CommandRequest): string {
  return usableKey(request) ?? reject('IDEMPOTENCY_KEY_REQUIRED', { field: 'requestKey' })
}

function requireChannel(user: User, definition: OperationDefinition, channel: string): void {
  const allowed = roles.get(user.role)?.service ? definition.serviceChannels?.includes(channel) : STAFF_CHANNELS.has(channel)
  if (!allowed) reject('VALIDATION_FAILED', { field: 'channel', detail: `${definition.code} is not available to ${user.role} on ${channel}` })
}

export class CommandPipeline {
  private readonly work = new UnitOfWork()
  private lastInstant = 0

  constructor(private readonly state: EngineState, private readonly services: PipelineServices) {}

  /** Strictly ascending, because the order of events is read from their times and a clock can stand still between two of them. */
  private now(): string {
    this.lastInstant = Math.max(this.services.clock(), this.lastInstant + 1)
    return new Date(this.lastInstant).toISOString()
  }

  execute(request: CommandRequest): CommandResult {
    const startedAt = this.services.clock()
    const correlationId = request.correlationId ?? this.services.newCorrelationId()
    try {
      return this.process(request, correlationId, startedAt)
    } catch (error) {
      this.work.rollback()
      const known = error instanceof EngineError ? error : new EngineError('INTERNAL_ERROR', { detail: error instanceof Error ? error.message : String(error) })
      const result = this.envelope(request, correlationId, { status: known.status, error: known })
      this.audit(request, result, correlationId, startedAt)
      this.work.commit()
      return result
    }
  }

  private process(request: CommandRequest, correlationId: string, startedAt: number): CommandResult {
    const { state, work, services } = this
    const user = requireUser(state, request.userId)
    const definition = requirePermission(user, request)
    const requestKey = requireKey(request)
    requireChannel(user, definition, request.channel)
    const payload = validatePayload(definition.code, definition.payload, request.payload)
    if (definition.code === 'BATCH_RUN') requireKnownStep(payload as unknown as Payloads['BATCH_RUN'])

    const fingerprint = sha256([definition.code, user.userId, request.channel, canonicalJson(payload)].join('\n'))
    const stored = Object.hasOwn(state.requests, requestKey) ? state.requests[requestKey] : undefined
    if (stored) {
      if (stored.fingerprint !== fingerprint) reject('IDEMPOTENCY_KEY_REUSED', { field: 'requestKey' })
      const replay = { ...stored.result, replayed: true }
      this.audit(request, replay, correlationId, startedAt)
      work.commit()
      return replay
    }
    if (definition.financial && state.day.state !== 'OPEN') reject('BUSINESS_DAY_CLOSED', { detail: state.day.state })

    const context: CommandContext = {
      state, work, user, requestKey, correlationId, operation: definition.code, channel: request.channel, checker: null, approvalId: null, tillId: null,
      now: () => this.now(), fault: services.fault,
    }
    const finish = (outcome: Outcome): CommandResult => {
      const result = this.envelope(request, correlationId, outcome)
      if (result.status !== 'REJECTED' && result.status !== 'FAILED') {
        work.put(state.requests, requestKey, {
          fingerprint, result, userId: user.userId, operation: definition.code, channel: request.channel, businessDate: result.businessDate, createdAt: context.now(),
        })
      }
      this.audit(request, result, correlationId, startedAt)
      return result
    }

    if (definition.code === 'BATCH_RUN') {
      const order = payload as unknown as Payloads['BATCH_RUN']
      const { error, result } = runBatch(context, order)
      const envelope = finish({ status: error ? 'FAILED' : 'COMPLETED', businessDate: order.businessDate, error, result })
      work.commit()
      return envelope
    }
    return this.post(context, definition, prepareOperation(context, payload), payload, finish)
  }

  private post(context: CommandContext, definition: OperationDefinition, prepared: Prepared, payload: Readonly<Record<string, unknown>>, finish: (outcome: Outcome) => CommandResult): CommandResult {
    const { state, work, services } = this
    if (this.needsApproval(context.user, definition, prepared)) {
      const approvalId = this.storeApproval(context, definition, prepared, payload)
      const pending = finish({ status: 'PENDING_APPROVAL', approvalId })
      services.fault('BEFORE_COMMIT')
      work.commit()
      return pending
    }
    const flagsBefore = state.sequences.riskFlag
    const effect = prepared.post()
    const riskFlags = Object.values(state.riskFlags).slice(flagsBefore).map((flag) => flag.flagId)
    const envelope = finish({
      status: effect.journal ? 'POSTED' : 'COMPLETED',
      reference: effect.journal?.reference ?? null,
      approvalId: definition.code === 'APPROVE' || definition.code === 'REJECT' ? String(payload.approvalId) : null,
      result: riskFlags.length > 0 ? { ...effect.result, riskFlags } : (effect.result ?? null),
    })
    services.fault('BEFORE_COMMIT')
    work.commit()
    return effect.afterCommit ? this.deliver(context, envelope, effect.afterCommit) : envelope
  }

  /**
   * The rail answer is applied in a second transaction. When that cannot commit, the outgoing journal
   * stands, the order stays SENT and the end of day turns it into a visible doubt.
   */
  private deliver(context: CommandContext, committed: CommandResult, run: () => Readonly<Record<string, unknown>>): CommandResult {
    const { state, work } = this
    try {
      const result: CommandResult = { ...committed, result: { ...committed.result, ...run() } }
      const stored = context.requestKey === null ? undefined : state.requests[context.requestKey]
      if (stored) work.patch(stored, { result })
      work.commit()
      return result
    } catch {
      work.rollback()
      return committed
    }
  }

  private needsApproval(user: User, definition: OperationDefinition, { authority, needsSecondPerson }: Prepared): boolean {
    if (definition.approval === 'TILL_DIFFERENCE') return needsSecondPerson === true
    if (definition.approval !== 'OVER_AUTHORITY') return definition.approval === 'ALWAYS'
    return authority !== null && authority.amount > roleAuthority(user.role, authority.currency)
  }

  private storeApproval(context: CommandContext, definition: OperationDefinition, prepared: Prepared, payload: Readonly<Record<string, unknown>>): string {
    const { state, work } = this
    if (definition.approval === 'NEVER') throw new RangeError(`${definition.code} has no approval policy`)
    const number = state.sequences.approval + 1
    const approvalId = `AP${number}`
    work.patch(state.sequences, { approval: number })
    work.put(state.approvals, approvalId, {
      approvalId, operation: definition.code, channel: context.channel, originBranch: prepared.originBranch, maker: context.user.userId, checker: null, status: 'PENDING',
      policyReason: definition.approval, amount: prepared.authority ? formatMoney(prepared.authority.amount) : null,
      currency: prepared.authority?.currency ?? null, payload, requestKey: context.requestKey, tillId: prepared.tillId ?? null, summary: prepared.summary, businessDate: state.day.businessDate,
      requestedAt: context.now(), decidedAt: null, decisionReason: null, reference: null,
    })
    return approvalId
  }

  private envelope(request: CommandRequest, correlationId: string, outcome: Outcome): CommandResult {
    const error = outcome.error ?? null
    return {
      status: outcome.status,
      operation: request.operation,
      requestKey: usableKey(request),
      reference: outcome.reference ?? null,
      approvalId: outcome.approvalId ?? null,
      businessDate: outcome.businessDate ?? this.state.day.businessDate,
      executionMode: 'SIMULATION',
      replayed: false,
      correlationId,
      attempts: 1,
      error: error && { code: errorCatalogue.get(error.symbol)?.code ?? 'NXB9999', symbol: error.symbol, message: error.message, field: error.field, detail: error.detail },
      result: outcome.result ?? null,
    }
  }

  /** A replay is recorded with its own correlation identifier, on the day it arrives, and with the status of the stored result. */
  private audit(request: CommandRequest, result: CommandResult, correlationId: string, startedAt: number): void {
    const user = Object.hasOwn(this.state.users, request.userId) ? this.state.users[request.userId] : undefined
    const executionMs = Math.max(Math.round(this.services.clock() - startedAt), 0)
    appendAudit(this.state, this.work, {
      occurredAt: this.now(),
      businessDate: result.replayed ? this.state.day.businessDate : result.businessDate,
      userId: request.userId,
      role: user?.role ?? 'UNKNOWN',
      branch: user?.branch ?? '000',
      channel: channels.has(request.channel) ? request.channel : 'NONE',
      operation: request.operation,
      requestKey: usableKey(request),
      outcome: result.status,
      errorCode: result.error?.code ?? null,
      reference: result.reference,
      approvalId: result.approvalId,
      replayed: result.replayed,
      correlationId,
      payloadDigest: isReadable(request.payload) ? sha256(canonicalJson(request.payload)) : null,
      executionMs,
    })
  }
}
