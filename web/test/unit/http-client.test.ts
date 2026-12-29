import { describe, expect, it, vi } from 'vitest'
import type { ExecutionMode } from '@/data/contract'
import { createHttpClient, type HttpOptions } from '@/data/http-client'
import { createStore } from '@/lib/store'
import { onWorkspaceReset } from '@/lib/workspace'
import { proxyPage, refusal, reply } from '../support/reply'

const TRANSFER = { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' }
const POSTED = { status: 'POSTED', replayed: false, executionMode: 'REFERENCE', reference: 'NX40019' }
const FAILED = (symbol: string) => ({ status: 'FAILED', replayed: false, executionMode: 'REFERENCE', ...refusal(symbol) })
const UNTIL = '2026-02-02T17:00:00+07:00'
const key = (requestKey = 'key-00000001') => ({ requestKey, channel: 'TELLER' as const })
const session = (userId: string, token = userId, engine?: ExecutionMode) => reply(200, { token, expiresAt: UNTIL, user: { userId, name: userId } }, engine)

function connect(options: Partial<HttpOptions> = {}) {
  const send = vi.fn<typeof fetch>()
  const client = createHttpClient({ fetch: send, isOnline: () => true, ...options })
  const changes: string[] = []
  client.subscribe((change) => changes.push(change))
  const signIn = (userId: string, engine?: ExecutionMode) => {
    send.mockResolvedValueOnce(session(userId, userId, engine))
    return client.login!.signIn(userId, 'x')
  }
  const answer = (...answers: Response[]) => answers.forEach((each) => send.mockResolvedValueOnce(each))
  return { client, send, changes, signIn, answer, state: () => client.login!.state.get() }
}

const forgets = createStore(0)
onWorkspaceReset(() => forgets.set((count) => count + 1))

describe('commands over HTTP', () => {
  it('send the key, the channel and the token', async () => {
    const { client, send, signIn, answer } = connect()
    await signIn('TELLER01')
    answer(reply(200, POSTED))
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, { requestKey: 'key-00000005', channel: '5250' })).toEqual({ kind: 'RESULT', result: POSTED })
    const [url, init] = send.mock.lastCall!
    const headers = new Headers(init!.headers)
    expect(url).toMatch(/^\/api\/v1\/commands\//)
    expect([headers.get('Idempotency-Key'), headers.get('X-Nexus-Channel'), headers.get('Authorization')]).toEqual(['key-00000005', '5250', 'Bearer TELLER01'])
    expect(JSON.parse(init!.body as string)).toEqual(TRANSFER)
  })

  it.each([
    ['a timeout', () => Promise.reject(new DOMException('late', 'TimeoutError'))],
    ['a connection that breaks', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a page of a proxy', () => Promise.resolve(proxyPage(502))],
    ['a refusal by a proxy', () => Promise.resolve(proxyPage(404))],
    ['an envelope that no engine signed', () => Promise.resolve(proxyPage(200, JSON.stringify(POSTED)))],
    ['an empty body', () => Promise.resolve(new Response('', { status: 200, headers: { 'X-Nexus-Execution-Mode': 'REFERENCE' } }))],
    ['an engine that names itself the simulation', () => Promise.resolve(reply(200, POSTED, 'SIMULATION'))],
    ['HTTP 504 whatever it carries', () => Promise.resolve(reply(504, FAILED('INTERNAL_ERROR')))],
    ['OUTCOME_UNKNOWN whatever its status', () => Promise.resolve(reply(500, FAILED('OUTCOME_UNKNOWN')))],
  ])('have an unknown outcome after %s', async (_name, send) => {
    const { client } = connect({ fetch: send })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, key())).toEqual({ kind: 'UNKNOWN' })
  })

  it('that were rolled back are a definite failure', async () => {
    const { client, answer } = connect()
    answer(reply(500, FAILED('FAULT_INJECTED')))
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, key())).toEqual({ kind: 'RESULT', result: FAILED('FAULT_INJECTED') })
  })

  it('on an engine without its service fail, and are sent only once', async () => {
    const { client, send, answer } = connect()
    answer(reply(503, { ...FAILED('NATIVE_UNAVAILABLE'), executionMode: 'NATIVE' }, 'NATIVE'))
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, key())).toMatchObject({ kind: 'RESULT', result: { status: 'FAILED', executionMode: 'NATIVE' } })
    expect(send).toHaveBeenCalledTimes(1)
    expect(client.engine.get()).toBe('NATIVE')
  })

  it('stop waiting after the time limit', async () => {
    const never: typeof fetch = (_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)))
    const { client } = connect({ fetch: never, commandTimeoutMs: 20 })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, key())).toEqual({ kind: 'UNKNOWN' })
  })

  it('are not sent while offline', async () => {
    const { client, send } = connect({ isOnline: () => false })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, key())).toEqual({ kind: 'NOT_SENT' })
    await expect(client.read('auth/me', {})).rejects.toMatchObject({ kind: 'OFFLINE' })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('reads over HTTP', () => {
  it.each([
    ['UNAUTHENTICATED', reply(401, refusal('UNAUTHENTICATED'))],
    ['DENIED', reply(403, refusal('FORBIDDEN'))],
    ['NOT_FOUND', reply(404, refusal('ACCOUNT_NOT_FOUND'))],
    ['REFUSED', reply(400, refusal('VALIDATION_FAILED'))],
    ['REFUSED', reply(503, refusal('NATIVE_UNAVAILABLE'), 'NATIVE')],
    ['THROTTLED', proxyPage(429)],
    ['NO_REPLY', proxyPage(502)],
    ['UNUSABLE', proxyPage(404)],
    ['UNUSABLE', proxyPage(200)],
    ['UNUSABLE', proxyPage(200, '{"userId":"TELLER01"}')],
  ])('fail as %s', async (kind, answered) => {
    const { client, answer } = connect()
    answer(answered)
    await expect(client.read('auth/me', {})).rejects.toMatchObject({ kind })
  })

  it('ask nothing but who it is without a session', async () => {
    const { client, send } = connect()
    await expect(client.read('system/info', {})).rejects.toMatchObject({ kind: 'UNAUTHENTICATED' })
    expect(send).not.toHaveBeenCalled()
  })

  it('find no stored result only when an engine says so', async () => {
    const { client, answer } = connect()
    answer(reply(404, refusal('NOT_FOUND')))
    expect(await client.storedResult('key-00000009')).toBeUndefined()
    answer(proxyPage(404))
    await expect(client.storedResult('key-00000009')).rejects.toMatchObject({ kind: 'UNUSABLE' })
    answer(proxyPage(503))
    await expect(client.storedResult('key-00000009')).rejects.toMatchObject({ kind: 'NO_REPLY' })
  })
})

describe('the engine', () => {
  it('is unknown until an answer names it', async () => {
    const { client, answer } = connect()
    expect(client.engine.get()).toBeUndefined()
    answer(proxyPage(502))
    await expect(client.read('auth/me', {})).rejects.toThrow()
    expect(client.engine.get()).toBeUndefined()
    answer(reply(401, refusal('UNAUTHENTICATED'), 'NATIVE'))
    await expect(client.read('auth/me', {})).rejects.toThrow()
    expect(client.engine.get()).toBe('NATIVE')
  })

  it('ends the session and forgets the work when another one answers', async () => {
    const { client, changes, signIn, answer, state } = connect()
    await signIn('TELLER01')
    const before = forgets.get()
    answer(reply(200, {}, 'NATIVE'))
    await client.read('overview', {})
    expect(state()).toEqual({ at: 'SIGNED_OUT', ended: { why: 'ENGINE', userId: 'TELLER01', engine: 'REFERENCE' } })
    expect(forgets.get()).toBe(before + 1)
    expect(changes).toEqual(['SESSION', 'SESSION'])
  })

  it('that changed while nobody was signed in starts with no work either', async () => {
    const { client, changes, signIn } = connect()
    await signIn('TELLER01')
    client.login!.signOut()
    const before = forgets.get()
    await signIn('TELLER01', 'NATIVE')
    expect(forgets.get()).toBe(before + 1)
    expect(changes.at(-1)).toBe('SESSION')
  })
})

describe('the session', () => {
  it('survives a reload of the tab', async () => {
    const { signIn } = connect()
    await signIn('TELLER01')
    const reloaded = connect()
    expect(reloaded.state()).toEqual({ at: 'SIGNED_IN', userId: 'TELLER01', expiresAt: UNTIL })
    reloaded.answer(reply(200, {}))
    await reloaded.client.read('overview', {})
    expect(new Headers(reloaded.send.mock.lastCall![1]!.headers).get('Authorization')).toBe('Bearer TELLER01')
  })

  it('ends when the server says so, keeps the work, and goes on for the same person', async () => {
    const { client, changes, signIn, answer, state } = connect()
    await signIn('TELLER01')
    const before = forgets.get()
    answer(reply(401, refusal('UNAUTHENTICATED')))
    await expect(client.read('overview', {})).rejects.toMatchObject({ kind: 'UNAUTHENTICATED' })
    expect(state()).toMatchObject({ at: 'SIGNED_OUT', ended: { why: 'EXPIRED', userId: 'TELLER01' } })
    await signIn('TELLER01')
    expect(changes).toEqual(['SESSION', 'RENEWED'])
    expect(forgets.get()).toBe(before)
  })

  it('of somebody else starts from nothing', async () => {
    const { client, changes, signIn, answer } = connect()
    await signIn('TELLER01')
    answer(reply(401, refusal('UNAUTHENTICATED')))
    await expect(client.read('overview', {})).rejects.toThrow()
    await signIn('HEADTLR01')
    expect(changes).toEqual(['SESSION', 'SESSION'])
  })

  it('does not end because a server is away', async () => {
    const { client, signIn, answer, state } = connect()
    await signIn('TELLER01')
    answer(proxyPage(502), proxyPage(401))
    await expect(client.read('overview', {})).rejects.toMatchObject({ kind: 'NO_REPLY' })
    await expect(client.read('overview', {})).rejects.toMatchObject({ kind: 'UNUSABLE' })
    expect(state().at).toBe('SIGNED_IN')
  })

  it('is not ended by a late answer to the one before it', async () => {
    const { client, send, signIn, state } = connect()
    await signIn('TELLER01')
    let late!: (response: Response) => void
    send.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
    const reading = client.read('overview', {})
    client.login!.signOut()
    await signIn('HEADTLR01')
    late(reply(401, refusal('UNAUTHENTICATED')))
    await expect(reading).rejects.toThrow()
    expect(state()).toMatchObject({ at: 'SIGNED_IN', userId: 'HEADTLR01' })
  })

  it('leaves nothing of its token behind', async () => {
    const { client, signIn } = connect()
    await signIn('TELLER01')
    expect(JSON.stringify({ ...sessionStorage })).toContain('TELLER01')
    client.login!.signOut()
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('TELLER01')
    expect(JSON.stringify({ ...localStorage })).not.toContain('TELLER01')
  })
})
