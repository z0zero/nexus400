import operations from '@contracts/catalog/operations.json'
import { ClientFailure, type BankClient, type CommandOutcome } from './client'
import type { CommandResult, CurrentUser, DataOf, ExecutionMode, ParamsOf, Resource } from './contract'
import { createStore, persistentStore } from '@/lib/store'

const READ_TIMEOUT_MS = 10_000
const COMMAND_TIMEOUT_MS = 20_000

export interface HttpOptions {
  baseUrl?: string
  fetch?: typeof fetch
  isOnline?: () => boolean
  readTimeoutMs?: number
  commandTimeoutMs?: number
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isEnvelope = (value: unknown): value is CommandResult => typeof value === 'object' && value !== null && 'status' in value && 'executionMode' in value && 'replayed' in value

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

function failureOf(status: number, body: unknown): ClientFailure {
  const symbol = (body as { error?: { symbol?: string } } | undefined)?.error?.symbol
  if (status === 401) return new ClientFailure('UNAUTHENTICATED', symbol)
  if (status === 403) return new ClientFailure('DENIED', symbol)
  if (status === 404) return new ClientFailure('NOT_FOUND', symbol)
  if (status < 500 || symbol) return new ClientFailure('REFUSED', symbol)
  return new ClientFailure('NO_REPLY')
}

export function createHttpClient(options: HttpOptions = {}): BankClient {
  const { baseUrl = '', fetch: send = (...args) => fetch(...args), isOnline = () => navigator.onLine !== false, readTimeoutMs = READ_TIMEOUT_MS, commandTimeoutMs = COMMAND_TIMEOUT_MS } = options
  const token = persistentStore<string>({ key: 'nexus400.token', version: 1, area: 'session', accepts: isText }, '')
  const changes = createStore(0)

  async function call(path: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: unknown }> {
    const headers = new Headers(init.headers)
    headers.set('Accept', 'application/json')
    if (token.get()) headers.set('Authorization', `Bearer ${token.get()}`)
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await send(`${baseUrl}/api/v1/${path}`, { ...init, headers, cache: 'no-store', signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout })
    const text = await response.text()
    try {
      return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined }
    } catch {
      return { status: response.status, body: undefined }
    }
  }

  async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    if (!isOnline()) throw new ClientFailure('OFFLINE')
    let reply: { status: number; body: unknown }
    try {
      reply = await call(path, { signal }, readTimeoutMs)
    } catch (error) {
      if (signal?.aborted) throw error
      throw new ClientFailure('NO_REPLY')
    }
    if (reply.status === 401) token.set('')
    if (reply.status !== 200) throw failureOf(reply.status, reply.body)
    if (reply.body === undefined) throw new ClientFailure('UNUSABLE')
    return reply.body as T
  }

  return {
    kind: 'http',
    executionMode: async () => (await get<{ executionMode: ExecutionMode }>('system/info')).executionMode,
    read: <R extends Resource>(resource: R, params: ParamsOf<R>, signal?: AbortSignal) => get<DataOf<R>>(buildUrl(resource, params as Record<string, unknown>), signal),

    async command(operation, payload, { requestKey, channel }): Promise<CommandOutcome> {
      const path = operations.operations.find(({ code }) => code === operation)?.path
      if (!path) throw new Error(`Unknown operation ${operation}`)
      if (!isOnline()) return { kind: 'NOT_SENT' }
      try {
        const { body } = await call(`commands/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey, 'X-Nexus-Channel': channel }, body: JSON.stringify(payload) }, commandTimeoutMs)
        // Only the contract's envelope is an answer. A proxy page, an empty body or a cut connection is not.
        // OUTCOME_UNKNOWN is the server saying that its own database may have committed. That is no failure either.
        return isEnvelope(body) && body.error?.symbol !== 'OUTCOME_UNKNOWN' ? { kind: 'RESULT', result: body } : { kind: 'UNKNOWN' }
      } catch {
        return { kind: 'UNKNOWN' }
      }
    },

    async storedResult(requestKey) {
      try {
        return await get<CommandResult>(`requests/${encodeURIComponent(requestKey)}`)
      } catch (error) {
        if (error instanceof ClientFailure && error.kind === 'NOT_FOUND') return undefined
        throw error
      }
    },

    subscribe: (listener) => changes.subscribe(() => listener('SESSION')),

    login: {
      async signIn(userId, password) {
        let reply: { status: number; body: unknown }
        try {
          reply = await call('auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, password }) }, readTimeoutMs)
        } catch {
          throw new ClientFailure('NO_REPLY')
        }
        if (reply.status !== 200) throw failureOf(reply.status, reply.body)
        const session = reply.body as { token: string; user: CurrentUser }
        token.set(session.token)
        changes.set((count) => count + 1)
        return session.user
      },
      signOut() {
        token.set('')
        changes.set((count) => count + 1)
      },
    },
  }
}
