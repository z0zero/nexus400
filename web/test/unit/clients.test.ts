import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHttpClient } from '@/data/http-client'
import { createSimClient } from '@/data/sim-client'
import { closeDays, must } from '../support/history'

const TRANSFER = { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' }
const options = (requestKey: string) => ({ requestKey, channel: 'TELLER' as const })
const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

afterEach(() => vi.restoreAllMocks())

describe('simulation client', () => {
  it('posts, stores the result under its key and survives a reload', async () => {
    const client = createSimClient()
    const first = await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000001'))
    expect(first).toMatchObject({ kind: 'RESULT', result: { status: 'POSTED', reference: 'NX40019', executionMode: 'SIMULATION' } })
    const reloaded = createSimClient()
    expect(await reloaded.read('accounts/{accountNo}', { accountNo: '001400000001' })).toMatchObject({ availableBalance: '12000000.00' })
    expect(await reloaded.storedResult('key-00000001')).toMatchObject({ reference: 'NX40019', replayed: true })
  })

  it('posts although the reply is lost, and a retry with the same key does not post again', async () => {
    const client = createSimClient()
    client.demo!.setNetwork('LOSE_REPLY')
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000002'))).toEqual({ kind: 'UNKNOWN' })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000002'))).toMatchObject({ result: { reference: 'NX40019', replayed: true } })
    expect(await client.read('accounts/{accountNo}', { accountNo: '001400000001' })).toMatchObject({ availableBalance: '12000000.00' })
  })

  it('has no stored result when the request itself was lost', async () => {
    const client = createSimClient()
    client.demo!.setNetwork('LOSE_REQUEST')
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000003'))).toEqual({ kind: 'UNKNOWN' })
    expect(await client.storedResult('key-00000003')).toBeUndefined()
  })

  it('refuses what the role may not read', async () => {
    await expect(createSimClient().read('recon/runs', {})).rejects.toMatchObject({ kind: 'DENIED' })
  })

  it('shows a teller only their own till, whatever user is asked for', async () => {
    const client = createSimClient()
    const own = await client.read('tills', { user: 'TELLER02' })
    expect(own.items.length).toBeGreaterThan(0)
    expect(own.items.every(({ userId }) => userId === 'TELLER01')).toBe(true)
    client.demo!.actAs('HEADTLR01')
    expect((await client.read('tills', { user: 'TELLER02' })).items).toEqual([])
    expect((await client.read('tills', { user: 'TELLER01' })).total).toBe(own.total)
  })

  it('filters virtual accounts by status and shows the range of a parameter', async () => {
    const client = createSimClient()
    const all = await client.read('payments/virtual-accounts', {})
    expect((await client.read('payments/virtual-accounts', { status: 'ACTIVE' })).total).toBe(all.total)
    expect((await client.read('payments/virtual-accounts', { status: 'CLOSED' })).total).toBe(0)
    const { parameters } = (await client.read('params/{set}', { set: 'parameters' })) as unknown as { parameters: Record<string, unknown>[] }
    expect(parameters.length).toBeGreaterThan(0)
    expect(parameters.every((parameter) => 'min' in parameter && 'max' in parameter)).toBe(true)
  })

  it('serves stored balances, rate history and the replayed mark of the audit trail', async () => {
    const client = createSimClient()
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1000.00' })
    await closeDays(client, 1)
    client.demo!.actAs('OPER01')
    const { items } = await client.read('gl/snapshots', { kind: 'EOM', currency: 'IDR' })
    expect(items.length).toBeGreaterThan(0)
    expect(items.every(({ kind, businessDate }) => kind === 'EOM' && businessDate === '2026-01-30')).toBe(true)
    client.demo!.actAs('FINANCE01')
    const rates = await client.read('fx/rates/history', { currency: 'USD' })
    expect(rates.items.length).toBeGreaterThan(0)
    expect(rates.items.every(({ currency }) => currency === 'USD')).toBe(true)
    client.demo!.actAs('AUDITOR01')
    const records = (await client.read('audit', {})).items
    expect(records.length).toBeGreaterThan(0)
    expect(records.every(({ replayed }) => replayed === false)).toBe(true)
  })

  it('explains a flagged journal only to those who may read risk flags', async () => {
    const client = createSimClient()
    client.demo!.actAs('HEADTLR31')
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '150000000.00' })
    const seenBy = (userId: string) => {
      client.demo!.actAs(userId)
      return client.read('journals/{reference}', { reference: 'NX40019' })
    }
    expect((await seenBy('AUDITOR01')).riskFlags).toMatchObject([{ reference: 'NX40019', status: 'OPEN' }])
    const teller = await seenBy('TELLER31')
    expect(teller.riskFlags).toBeNull()
    expect(teller.events.map(({ type }) => type)).toContain('RISK_FLAGGED')
  })

  it('says so when the browser cannot save the sandbox, and recovers with a reset', async () => {
    const client = createSimClient()
    expect(client.demo!.storage.get()).toBe('SAVED')
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000004'))).toMatchObject({ result: { status: 'POSTED' } })
    expect(client.demo!.storage.get()).toBe('FAILED')
    full.mockRestore()
    await client.demo!.reset()
    expect(client.demo!.storage.get()).toBe('SAVED')
  })

  it('says so when the browser gives this site no storage at all, and works without', async () => {
    const refused = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    try {
      const client = createSimClient()
      expect(client.demo!.storage.get()).toBe('BLOCKED')
      expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000005'))).toMatchObject({ result: { status: 'POSTED' } })
      await client.demo!.reset()
      expect(client.demo!.storage.get()).toBe('BLOCKED')
    } finally {
      refused.mockRestore()
    }
  })

  it.each([
    ['another engine', JSON.stringify({ version: 1, value: JSON.stringify({ format: 'nexus400-simulation-1', state: {} }) })],
    ['another layout', JSON.stringify({ version: 0, value: 'x' })],
    ['a damaged entry', '{"version":1,"val'],
  ])('drops the bank of %s with its drafts, and says so until it is read', async (_, stored) => {
    sessionStorage.setItem('nexus400.snapshot', stored)
    sessionStorage.setItem('nexus400.work.transfer.TELLER01', '{}')
    const client = createSimClient()
    expect(client.demo!.dropped.get()).toBe(true)
    expect(sessionStorage.getItem('nexus400.work.transfer.TELLER01')).toBeNull()
    expect((await client.read('system/business-day', {})).businessDate).toBe('2026-01-30')
    expect(createSimClient().demo!.dropped.get()).toBe(false)
  })
})

describe('HTTP client', () => {
  const envelope = { status: 'POSTED', replayed: false, executionMode: 'NATIVE', reference: 'NX40019' }

  it('sends the key, the channel and the token', async () => {
    const send = vi.fn<typeof fetch>(async () => reply(200, { token: 'abc', user: { userId: 'TELLER01' } }))
    const client = createHttpClient({ fetch: send, isOnline: () => true })
    await client.login!.signIn('TELLER01', 'x')
    send.mockResolvedValueOnce(reply(200, envelope))
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, { requestKey: 'key-00000005', channel: '5250' })).toEqual({ kind: 'RESULT', result: envelope })
    const [url, init] = send.mock.lastCall!
    const headers = new Headers(init!.headers)
    expect(url).toMatch(/^\/api\/v1\/commands\//)
    expect([headers.get('Idempotency-Key'), headers.get('X-Nexus-Channel'), headers.get('Authorization')]).toEqual(['key-00000005', '5250', 'Bearer abc'])
    expect(JSON.parse(init!.body as string)).toEqual(TRANSFER)
  })

  it('takes the engine name from the server, so native is shown as native', async () => {
    const client = createHttpClient({ fetch: async () => reply(200, { executionMode: 'NATIVE' }), isOnline: () => true })
    expect(await client.executionMode()).toBe('NATIVE')
  })

  it.each([
    ['a timeout', async () => Promise.reject(new DOMException('late', 'TimeoutError'))],
    ['a proxy page', async () => reply(502, '<html>bad gateway</html>')],
    ['an empty body', async () => reply(200, '')],
    ['a server that does not know it itself', async () => reply(504, { status: 'FAILED', replayed: false, executionMode: 'NATIVE', error: { code: 'NXB9004', symbol: 'OUTCOME_UNKNOWN', message: '' } })],
  ])('treats %s as an unknown outcome', async (_name, send) => {
    const client = createHttpClient({ fetch: send as typeof fetch, isOnline: () => true })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000006'))).toEqual({ kind: 'UNKNOWN' })
  })

  it('treats a fault that was rolled back as a definite failure', async () => {
    const failed = { status: 'FAILED', replayed: false, executionMode: 'REFERENCE', error: { code: 'NXB9003', symbol: 'FAULT_INJECTED', message: '' } }
    const client = createHttpClient({ fetch: async () => reply(500, failed), isOnline: () => true })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000008'))).toEqual({ kind: 'RESULT', result: failed })
  })

  it('stops waiting after the time limit', async () => {
    const never: typeof fetch = (_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)))
    const client = createHttpClient({ fetch: never, isOnline: () => true, commandTimeoutMs: 20 })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000007'))).toEqual({ kind: 'UNKNOWN' })
  })

  it('does not send anything while offline', async () => {
    const send = vi.fn<typeof fetch>()
    const client = createHttpClient({ fetch: send, isOnline: () => false })
    expect(await client.command('TRANSFER_INTERNAL', TRANSFER, options('key-00000008'))).toEqual({ kind: 'NOT_SENT' })
    await expect(client.read('overview', {})).rejects.toMatchObject({ kind: 'OFFLINE' })
    expect(send).not.toHaveBeenCalled()
  })

  it('reads a missing stored result as not found and any other failure as a failure', async () => {
    const send = vi.fn<typeof fetch>(async () => reply(404, { error: { symbol: 'NOT_FOUND' } }))
    const client = createHttpClient({ fetch: send, isOnline: () => true })
    expect(await client.storedResult('key-00000009')).toBeUndefined()
    send.mockResolvedValueOnce(reply(503, ''))
    await expect(client.storedResult('key-00000009')).rejects.toMatchObject({ kind: 'NO_REPLY' })
  })
})
