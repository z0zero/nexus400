import { readFileSync } from 'node:fs'
import { ClientFailure, type FailureKind } from '@/data/client'
import type { CommandChannel, ExecutionMode, Operation, PayloadOf, Resource, Schemas } from '@/data/contract'
import operations from '@contracts/catalog/operations.json'
import { createHttpClient } from '@/data/http-client'
import { createSimClient } from '@/data/sim-client'
import { refusal, reply } from './reply'

const openapi = readFileSync('../contracts/openapi/nexus400.yaml', 'utf8')
const RESOURCES = [...openapi.matchAll(/^ {2}\/api\/v1\/(\S+):\n {4}get:/gm)].map(([, path]) => path as Resource)
const STATUS: Partial<Record<FailureKind, readonly [number, string]>> = { DENIED: [403, 'FORBIDDEN'], NOT_FOUND: [404, 'NOT_FOUND'], REFUSED: [400, 'VALIDATION_FAILED'] }
export const PASSWORD = 'a synthetic password'

/** The resource behind an address. An address without a parameter goes before one that would take the same words as a value. */
function find(path: string): { resource: Resource; params: Record<string, string> } | undefined {
  const [address = '', search] = path.split('?')
  for (const resource of [...RESOURCES].sort((left, right) => left.split('{').length - right.split('{').length)) {
    const found = new RegExp(`^${resource.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`).exec(address)
    if (found) return { resource, params: { ...Object.fromEntries(new URLSearchParams(search)), ...found.groups } }
  }
  return undefined
}

/** A server that answers over HTTP with sessions, as the reference server does. The rules behind it are those of the simulation. */
export function openServer() {
  const bank = createSimClient(undefined, { keep: false })
  const sessions = new Map<string, string>()
  let signIns = 0
  const server = {
    bank,
    mode: 'REFERENCE' as ExecutionMode,
    native: { state: 'NOT_CONFIGURED', osRelease: null, serviceVersion: null, missingOperations: [], checkedAt: null, detail: null } as Schemas['NativeStatus'],
    away: false,
    /** What a restart does: nobody is known any more. */
    endSessions: () => sessions.clear(),
    /** Answers a reset in place of the bank. */
    reset: undefined as Response | undefined,
    client: createHttpClient({ isOnline: () => true, fetch: (url, init) => answer(String(url), init) }),
  }

  const answer = async (url: string, init: RequestInit = {}): Promise<Response> => {
    if (server.away) throw new TypeError('Failed to fetch')
    const say = (status: number, body: unknown) => reply(status, body, server.mode)
    const path = url.replace(/^.*\/api\/v1\//, '')
    const headers = new Headers(init.headers)
    const body = init.body ? (JSON.parse(init.body as string) as Record<string, string>) : {}
    if (path === 'auth/login') {
      const user = bank.demo!.users().find(({ userId }) => userId === body.userId)
      if (!user || body.password !== PASSWORD) return say(401, refusal('UNAUTHENTICATED'))
      const token = `session-${++signIns}`
      sessions.set(token, user.userId)
      return say(200, { token, expiresAt: new Date(Date.now() + 28_800_000).toISOString(), user })
    }
    const userId = sessions.get((headers.get('Authorization') ?? '').replace('Bearer ', ''))
    if (!userId) return say(401, refusal('UNAUTHENTICATED'))
    bank.demo!.actAs(userId)
    if (path === 'sandbox/reset') {
      if (server.reset) return server.reset
      await bank.demo!.reset()
      return say(200, {})
    }
    if (path.startsWith('commands/')) {
      const operation = operations.operations.find((each) => `commands/${each.path}` === path)!.code as Operation
      const outcome = await bank.command(operation, body as unknown as PayloadOf<Operation>, { requestKey: headers.get('Idempotency-Key')!, channel: headers.get('X-Nexus-Channel') as CommandChannel })
      return outcome.kind === 'RESULT' ? say(200, { ...outcome.result, executionMode: server.mode }) : say(504, {})
    }
    const found = find(path)
    if (!found) return say(404, refusal('NOT_FOUND'))
    try {
      const data = await bank.read(found.resource, found.params as never)
      if (found.resource !== 'system/info') return say(200, data)
      return say(200, { ...(data as object), mode: server.mode, sandbox: true, database: { product: 'PostgreSQL', version: '17.2' }, native: server.native })
    } catch (error) {
      const [status, symbol] = (error instanceof ClientFailure && STATUS[error.kind]) || [500, 'INTERNAL_ERROR']
      return say(status, refusal(symbol))
    }
  }
  return server
}
