import operations from '@contracts/catalog/operations.json'
import { createStore, persistentStore } from '@/lib/store'
import { resetWorkspace } from '@/lib/workspace'
import { ClientFailure, type BankClient, type CommandOutcome, type OutsideChange, type SignInState } from './client'
import type { CommandResult, CurrentUser, DataOf, ExecutionMode, Operation, ParamsOf, Resource, Schemas } from './contract'

const READ_TIMEOUT_MS = 15_000
/** The server gives up on a contested lock after three times ten seconds. Whoever waits less throws a definitive answer away. */
const COMMAND_TIMEOUT_MS = 40_000
/** A batch answers when all of its steps are done. */
const BATCH_TIMEOUT_MS = 600_000
const ENGINE_HEADER = 'X-Nexus-Execution-Mode'

export interface HttpOptions {
  baseUrl?: string
  fetch?: typeof fetch
  isOnline?: () => boolean
  readTimeoutMs?: number
  commandTimeoutMs?: number
}

interface Reply {
  status: number
  body: unknown
  /** Undefined when no engine signed the answer: it came from a proxy or from another site, and says nothing about the bank. */
  engine: ExecutionMode | undefined
}

interface StoredSession {
  token: string
  userId: string
  expiresAt: string
  engine: ExecutionMode
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
/** A server never answers as the simulation, so such an answer is not one of the contract. */
const isServerEngine = (value: unknown): value is ExecutionMode => value === 'REFERENCE' || value === 'NATIVE'
const isEnvelope = (value: unknown): value is CommandResult => isRecord(value) && 'status' in value && 'executionMode' in value && 'replayed' in value
const isSession = (value: unknown): value is StoredSession | null =>
  value === null || (isRecord(value) && typeof value.token === 'string' && typeof value.userId === 'string' && typeof value.expiresAt === 'string' && isServerEngine(value.engine))
const isEngine = (value: unknown): value is ExecutionMode | null => value === null || isServerEngine(value)

/** Splits parameters into the path template and the query string. */
export function buildUrl(resource: string, params: Readonly<Record<string, unknown>>): string {
  const rest = new URLSearchParams()
  let path = resource
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    if (path.includes(`{${name}}`)) path = path.replace(`{${name}}`, encodeURIComponent(String(value)))
    else rest.set(name, String(value))
  }
  const query = rest.toString()
  return query ? `${path}?${query}` : path
}

function failureOf({ status, body, engine }: Reply): ClientFailure {
  if (status === 429) return new ClientFailure('THROTTLED')
  // A gateway in front of the server may refuse or lose a request too. Its 404 must not read as "this record does not exist".
  if (!engine) return new ClientFailure(status >= 500 ? 'NO_REPLY' : 'UNUSABLE')
  const symbol = (body as { error?: { symbol?: string } } | undefined)?.error?.symbol
  if (status === 401) return new ClientFailure('UNAUTHENTICATED', symbol)
  if (status === 403) return new ClientFailure('DENIED', symbol)
  if (status === 404) return new ClientFailure('NOT_FOUND', symbol)
  if (status < 500 || symbol) return new ClientFailure('REFUSED', symbol)
  return new ClientFailure('NO_REPLY')
}

const stateOf = (session: StoredSession | null): SignInState => (session ? { at: 'SIGNED_IN', userId: session.userId, expiresAt: session.expiresAt } : { at: 'SIGNED_OUT' })

/** The bank behind the REST contract. Which engine that is, reference or native, only its answers can say. */
export function createHttpClient(options: HttpOptions = {}): BankClient {
  const { baseUrl = '', fetch: send = (...args) => fetch(...args), isOnline = () => navigator.onLine !== false, readTimeoutMs = READ_TIMEOUT_MS, commandTimeoutMs } = options
  const session = persistentStore<StoredSession | null>({ key: 'nexus400.session', version: 1, area: 'session', accepts: isSession }, null)
  /** The books that drafts and open requests of this tab belong to. */
  const books = persistentStore<ExecutionMode | null>({ key: 'nexus400.books', version: 1, area: 'session', accepts: isEngine }, null)
  const engine = createStore<ExecutionMode | undefined>(undefined)
  const state = createStore<SignInState>(stateOf(session.get()))
  const listeners = new Set<(change: OutsideChange) => void>()
  const announce = (change: OutsideChange) => listeners.forEach((listener) => listener(change))
  /** Whose work is on the screen. It outlives the session, so that the same person can go on after signing in again. */
  let worker = session.get()?.userId

  function leave(ended?: { why: 'EXPIRED' | 'ENGINE' }): void {
    const before = session.get()
    session.set(null)
    if (!before) return
    if (ended?.why !== 'EXPIRED') worker = undefined
    if (ended?.why === 'ENGINE') resetWorkspace()
    state.set({ at: 'SIGNED_OUT', ended: ended && { ...ended, userId: before.userId, engine: before.engine } })
    if (ended?.why !== 'EXPIRED') announce('SESSION')
  }

  async function call(path: string, init: RequestInit, timeoutMs: number): Promise<Reply> {
    const headers = new Headers(init.headers)
    headers.set('Accept', 'application/json')
    const sender = session.get()
    if (sender) headers.set('Authorization', `Bearer ${sender.token}`)
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await send(`${baseUrl}/api/v1/${path}`, { ...init, headers, cache: 'no-store', signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout })
    const text = await response.text()
    const named = response.headers.get(ENGINE_HEADER)
    const reply: Reply = { status: response.status, body: undefined, engine: isServerEngine(named) ? named : undefined }
    try {
      reply.body = text ? (JSON.parse(text) as unknown) : undefined
    } catch {
      // Not JSON, so nothing an engine wrote.
    }
    if (reply.engine) engine.set(reply.engine)
    // A late answer to an earlier session must not end the present one.
    if (sender && reply.engine && session.get()?.token === sender.token) {
      if (reply.engine !== sender.engine) leave({ why: 'ENGINE' })
      else if (reply.status === 401) leave({ why: 'EXPIRED' })
    }
    return reply
  }

  async function ask(path: string, init: RequestInit, timeoutMs = readTimeoutMs): Promise<unknown> {
    if (!isOnline()) throw new ClientFailure('OFFLINE')
    let reply: Reply
    try {
      reply = await call(path, init, timeoutMs)
    } catch (error) {
      if (init.signal?.aborted) throw error
      throw new ClientFailure('NO_REPLY')
    }
    if (reply.status !== 200) throw failureOf(reply)
    if (reply.body === undefined || !reply.engine) throw new ClientFailure('UNUSABLE')
    return reply.body
  }
  const post = (path: string, body: object, timeoutMs?: number) => ask(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs)
  const patienceFor = (operation: Operation) => commandTimeoutMs ?? (operation === 'BATCH_RUN' ? BATCH_TIMEOUT_MS : COMMAND_TIMEOUT_MS)

  return {
    kind: 'http',
    engine,
    async read<R extends Resource>(resource: R, params: ParamsOf<R>, signal?: AbortSignal) {
      // Without a session only one question is worth asking, because the refusal of this one names the engine.
      if (!session.get() && resource !== 'auth/me') throw new ClientFailure('UNAUTHENTICATED')
      return (await ask(buildUrl(resource, params as Record<string, unknown>), { signal })) as DataOf<R>
    },

    async command(operation, payload, { requestKey, channel }): Promise<CommandOutcome> {
      const path = operations.operations.find(({ code }) => code === operation)?.path
      if (!path) throw new Error(`Unknown operation ${operation}`)
      if (!isOnline()) return { kind: 'NOT_SENT' }
      try {
        const { status, body, engine: answered } = await call(
          `commands/${path}`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey, 'X-Nexus-Channel': channel }, body: JSON.stringify(payload) },
          patienceFor(operation),
        )
        // Only the envelope of the contract is an answer. A proxy page, an empty body or a cut connection is not.
        // 504 and OUTCOME_UNKNOWN are a server saying that the books may have changed all the same. That is no failure either.
        if (!answered || status === 504 || !isEnvelope(body) || body.error?.symbol === 'OUTCOME_UNKNOWN') return { kind: 'UNKNOWN' }
        return { kind: 'RESULT', result: body }
      } catch {
        return { kind: 'UNKNOWN' }
      }
    },

    async storedResult(requestKey) {
      try {
        return (await ask(`requests/${encodeURIComponent(requestKey)}`, {})) as CommandResult
      } catch (error) {
        if (error instanceof ClientFailure && error.kind === 'NOT_FOUND') return undefined
        throw error
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    login: {
      state,
      async signIn(userId, password) {
        const { token, expiresAt, user } = (await post('auth/login', { userId, password })) as { token: string; expiresAt: string; user: CurrentUser }
        const answered = engine.get()!
        if (books.get() !== null && books.get() !== answered) {
          resetWorkspace()
          worker = undefined
        }
        books.set(answered)
        const goesOn = worker === user.userId
        worker = user.userId
        session.set({ token, expiresAt, userId: user.userId, engine: answered })
        state.set({ at: 'SIGNED_IN', userId: user.userId, expiresAt })
        announce(goesOn ? 'RENEWED' : 'SESSION')
        return user
      },
      signOut: () => leave(),
      async resetSandbox() {
        await post('sandbox/reset', { seed: 'core' } satisfies Schemas['SandboxResetRequest'], COMMAND_TIMEOUT_MS)
        resetWorkspace()
        announce('SESSION')
      },
    },
  }
}
