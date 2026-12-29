import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { closeDays, must } from '../support/history'

const TRANSFER = { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' }
const options = (requestKey: string) => ({ requestKey, channel: 'TELLER' as const })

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

  it('leaves the reversal of a manual journal to finance, and every other one to the other roles', async () => {
    const client = createSimClient()
    await must(client, 'TRANSFER_INTERNAL', TRANSFER)
    const { approvalId } = await must(client, 'REVERSAL', { reference: 'NX40019', reason: 'Wrong beneficiary' })
    client.demo!.actAs('AUDITOR01')
    expect((await client.read('approvals/{approvalId}', { approvalId: approvalId! })).approverRoles).toEqual(['HEAD_TELLER', 'BRANCH_MANAGER', 'BACK_OFFICE'])
    client.demo!.actAs('FINANCE01')
    const journal = await must(client, 'GL_JOURNAL', { narrative: 'Manual entry', lines: [{ branch: '001', gl: '5900', currency: 'IDR', drCr: 'D', amount: '1000.00' }, { branch: '001', gl: '2990', currency: 'IDR', drCr: 'C', amount: '1000.00' }] })
    client.demo!.actAs('FINANCE02')
    const { reference } = await must(client, 'APPROVE', { approvalId: journal.approvalId! })
    client.demo!.actAs('FINANCE01')
    const manual = await must(client, 'REVERSAL', { reference: reference!, reason: 'Wrong branch' })
    expect((await client.read('approvals/{approvalId}', { approvalId: manual.approvalId! })).approverRoles).toEqual(['FINANCE'])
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
