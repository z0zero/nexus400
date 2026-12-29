import { describe, expect, it, vi } from 'vitest'
import type { BankClient, CommandOutcome } from '@/data/client'
import type { CommandResult } from '@/data/contract'
import { checkIntent, createIntentStore, retryIntent, sendIntent, type SentRequest } from '@/data/intent'

const result = (status: string, extra: object = {}) => ({ status, replayed: false, executionMode: 'SIMULATION', reference: 'NX40019', ...extra }) as unknown as CommandResult
const transfer: SentRequest = { operation: 'TRANSFER_INTERNAL', payload: { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' }, channel: 'TELLER' }

/** A client that gives the listed answers in order and keeps the request keys it saw. */
function answering(...outcomes: CommandOutcome[]) {
  const keys: string[] = []
  const stored = vi.fn<BankClient['storedResult']>(async () => undefined)
  const client = {
    command: async (_operation: unknown, _payload: unknown, options: { requestKey: string }) => {
      keys.push(options.requestKey)
      return outcomes.shift() ?? { kind: 'UNKNOWN' }
    },
    storedResult: stored,
  } as unknown as BankClient
  return { client, keys, stored }
}

describe('one intent, one request key', () => {
  it('keeps the key through an unknown outcome, a check and a retry', async () => {
    const store = createIntentStore()
    const key = store.get().requestKey
    const { client, keys, stored } = answering({ kind: 'UNKNOWN' }, { kind: 'RESULT', result: result('POSTED', { replayed: true }) })
    expect((await sendIntent(store, client, transfer)).at).toBe('UNKNOWN')
    expect(await checkIntent(store, client)).toEqual({ at: 'UNKNOWN', checked: true })
    expect(stored).toHaveBeenCalledWith(key)
    expect((await retryIntent(store, client)).at).toBe('DONE')
    expect(keys).toEqual([key, key])
  })

  it('refuses a different request while an outcome is unknown', async () => {
    const store = createIntentStore()
    const { client, keys } = answering({ kind: 'UNKNOWN' })
    await sendIntent(store, client, transfer)
    await expect(sendIntent(store, client, { ...transfer, payload: { ...transfer.payload, amount: '1.00' } } as SentRequest)).rejects.toThrow('unknown outcome')
    expect(keys).toHaveLength(1)
  })

  it('asks for the stored result before it sends anything again', async () => {
    const store = createIntentStore()
    const { client, keys, stored } = answering({ kind: 'UNKNOWN' }, { kind: 'RESULT', result: result('POSTED') })
    await sendIntent(store, client, transfer)
    expect(await retryIntent(store, client)).toEqual({ at: 'UNKNOWN', checked: true })
    expect([keys.length, stored.mock.calls.length]).toEqual([1, 1])
    expect((await retryIntent(store, client)).at).toBe('DONE')
    expect(keys).toHaveLength(2)
  })

  it.each([
    ['FAILED', 'CONCURRENCY_EXHAUSTED'],
    ['FAILED', 'INTERNAL_ERROR'],
    ['FAILED', 'NATIVE_UNAVAILABLE'],
    ['REJECTED', 'UNAUTHENTICATED'],
    ['REJECTED', 'FORBIDDEN'],
  ])('stays unknown when the repetition is answered %s %s, which says nothing about the first request', async (status, symbol) => {
    const store = createIntentStore()
    const { client } = answering({ kind: 'UNKNOWN' }, { kind: 'RESULT', result: result(status, { error: { code: 'NXB0000', symbol, message: '' } }) })
    await sendIntent(store, client, transfer)
    await checkIntent(store, client)
    expect(await retryIntent(store, client)).toEqual({ at: 'UNKNOWN', checked: false, refusal: symbol })
  })

  it.each([
    ['REJECTED', 'INSUFFICIENT_FUNDS'],
    ['FAILED', 'FAULT_INJECTED'],
  ])('takes %s %s of the repetition as final, because the bank had looked up the key', async (status, symbol) => {
    const store = createIntentStore()
    const { client } = answering({ kind: 'UNKNOWN' }, { kind: 'RESULT', result: result(status, { error: { code: 'NXB0000', symbol, message: '' } }) })
    await sendIntent(store, client, transfer)
    await checkIntent(store, client)
    expect((await retryIntent(store, client)).at).toBe(status)
  })

  it('stays unknown when a retry never leaves the browser', async () => {
    const store = createIntentStore()
    const { client } = answering({ kind: 'UNKNOWN' }, { kind: 'NOT_SENT' })
    await sendIntent(store, client, transfer)
    await checkIntent(store, client)
    expect(await retryIntent(store, client)).toEqual({ at: 'UNKNOWN', checked: false, unreachable: true })
  })

  it('stays unknown when the check gets no answer', async () => {
    const store = createIntentStore()
    const { client, stored } = answering({ kind: 'UNKNOWN' })
    stored.mockRejectedValueOnce(new Error('offline'))
    await sendIntent(store, client, transfer)
    expect(await checkIntent(store, client)).toEqual({ at: 'UNKNOWN', checked: false, unreachable: true })
  })

  it('takes a stored result as the answer', async () => {
    const store = createIntentStore()
    const { client, stored } = answering({ kind: 'UNKNOWN' })
    stored.mockResolvedValueOnce(result('POSTED', { replayed: true }))
    await sendIntent(store, client, transfer)
    expect((await checkIntent(store, client)).at).toBe('DONE')
  })

  it('sends once for a double press', async () => {
    const store = createIntentStore()
    const { client, keys } = answering({ kind: 'RESULT', result: result('POSTED') })
    await Promise.all([sendIntent(store, client, transfer), sendIntent(store, client, transfer)])
    await sendIntent(store, client, transfer)
    expect(keys).toHaveLength(1)
  })

  it('keeps the key for the same request after a refusal and takes a new one for a changed request', async () => {
    const store = createIntentStore()
    const refused = result('REJECTED', { error: { code: 'NXB1106', symbol: 'INSUFFICIENT_FUNDS', message: '' } })
    const { client, keys } = answering({ kind: 'RESULT', result: refused }, { kind: 'RESULT', result: refused }, { kind: 'RESULT', result: result('POSTED') })
    await sendIntent(store, client, transfer)
    await sendIntent(store, client, transfer)
    await sendIntent(store, client, { ...transfer, payload: { ...transfer.payload, amount: '1.00' } } as SentRequest)
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })

  it('reports a key used for something else as a conflict', async () => {
    const { client } = answering({ kind: 'RESULT', result: result('REJECTED', { error: { code: 'NXB1201', symbol: 'IDEMPOTENCY_KEY_REUSED', message: '' } }) })
    expect(await sendIntent(createIntentStore(), client, transfer)).toEqual({ at: 'CONFLICT' })
  })

  it('treats a reload during sending as an unknown outcome with the same key', async () => {
    const store = createIntentStore('test')
    const { requestKey } = store.get()
    const client = { command: () => new Promise(() => undefined) } as unknown as BankClient
    void sendIntent(store, client, transfer)
    const reloaded = createIntentStore('test').get()
    expect(reloaded).toMatchObject({ requestKey, sent: transfer, phase: { at: 'UNKNOWN' } })
  })
})
