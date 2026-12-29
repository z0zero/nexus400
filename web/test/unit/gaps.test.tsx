import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { destinations } from '@/app/goto'
import { findRoute, optionOf } from '@/app/routes'
import { createSimClient } from '@/data/sim-client'
import { languageStore } from '@/i18n/core'
import { LedgerTable } from '@/ui/LedgerTable'
import { mount, openApp } from '../support/app'
import { must } from '../support/history'

afterEach(() => vi.unstubAllGlobals())

describe('a page the role cannot open', () => {
  it('names who can open it and lets one of them take over', async () => {
    const { user } = openApp('/customers/new')
    expect(await screen.findByRole('heading', { name: 'Your role cannot open this page' })).toBeInTheDocument()
    expect(document.body).toHaveTextContent('Teller cannot open it. It can be opened by: customer service.')
    expect(document.body.textContent).not.toContain('cif:write')
    await user.click(screen.getByRole('button', { name: /^Act as .+, Customer service$/i }))
    expect(await screen.findByLabelText('Full name')).toBeInTheDocument()
  })

  it('says what the page is for', async () => {
    const { client } = openApp('/ledger')
    expect(await screen.findByRole('heading', { name: 'Your role cannot open this page' })).toBeInTheDocument()
    expect(screen.getByText('Shows the balance of every ledger account and proves that debits equal credits.')).toBeInTheDocument()
    act(() => client.demo!.actAs('FINANCE01'))
    expect(await screen.findByRole('table', { name: 'GL accounts in IDR' })).toBeInTheDocument()
    expect(screen.queryByText('Shows the balance of every ledger account and proves that debits equal credits.')).toBeNull()
  })

  it('says it in Indonesian without a permission code', async () => {
    languageStore.set('id')
    openApp('/customers/new')
    expect(await screen.findByRole('heading', { name: 'Peran Anda tidak dapat membuka halaman ini' })).toBeInTheDocument()
    expect(screen.getByText('Membuat berkas nasabah baru, yang diperlukan untuk setiap rekening.')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\b[a-z]+:[a-z]+\b/)
  })
})

describe('going to a page', () => {
  it('opens the account for its number, not the journal', () => {
    const paths = (input: string) => destinations(input, () => true).map(({ path }) => path)
    expect(paths('0014-0000-0001')).toEqual(['/accounts/001400000001'])
    expect(paths('001400000001')).toEqual(['/accounts/001400000001'])
    expect(paths('0010000001')).toEqual(['/customers/0010000001'])
  })

  it('marks the option of the page itself, and the area for a page without one', () => {
    const optionAt = (path: string) => optionOf(findRoute(path)!.route)
    expect(optionAt('/activity')).toBe(34)
    expect(optionAt('/customers/0010000001')).toBe(optionAt('/customers'))
  })
})

describe('typed input', () => {
  it('survives a change of the simulated network', async () => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    const { user } = openApp('/customers/new', client)
    await user.type(await screen.findByLabelText('Full name'), 'Rani Kartika')
    for (const network of ['OFFLINE', 'LOSE_REPLY', 'NORMAL'] as const) {
      act(() => client.demo!.setNetwork(network))
      expect(await screen.findByLabelText('Full name')).toHaveValue('Rani Kartika')
    }
  })

  it('does not go to the next person', async () => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    const { user } = openApp('/customers/new', client)
    await user.type(await screen.findByLabelText('Full name'), 'Rani Kartika')
    act(() => client.demo!.actAs('CSR21'))
    await waitFor(async () => expect(await screen.findByLabelText('Full name')).toHaveValue(''))
  })
})

describe('a payment order that needs a decision', () => {
  it('is not offered for approval to the person who sent it', async () => {
    const client = createSimClient()
    client.demo!.actAs('BACKOFC02')
    const { result } = await must(client, 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: '001400000001', toBank: 'BANK-B', toAccountNo: '1234567888', beneficiaryName: 'Synthetic Person', amount: '100000.00' })
    client.demo!.actAs('BACKOFC01')
    const { approvalId } = await must(client, 'ORDER_RESOLVE', { orderId: result!.orderId!, outcome: 'SETTLED' })
    client.demo!.actAs('BACKOFC02')
    const sender = openApp(`/approvals/${approvalId}`, client)
    expect(await screen.findByText(/You sent this payment order/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve and post' })).not.toBeInTheDocument()
    sender.unmount()
    client.demo!.actAs('FINANCE01')
    openApp(`/approvals/${approvalId}`, client)
    expect(await screen.findByRole('button', { name: 'Approve and post' })).toBeInTheDocument()
  })
})

describe('a table that is wider than its place', () => {
  const table = <LedgerTable caption="Orders" columns={[{ id: 'a', header: 'A', cell: (row: string) => row }]} rows={['x']} rowKey={(row) => row} rowName={(row) => row} />
  const withWidth = (content: number) => {
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: () => void) {}
      observe = () => this.report()
      disconnect = () => undefined
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(content)
  }
  afterEach(() => vi.restoreAllMocks())

  it('takes the focus and says that there is more', async () => {
    withWidth(900)
    mount(table)
    const frame = await screen.findByRole('group', { name: 'Orders' })
    expect(frame).toHaveAttribute('tabindex', '0')
    expect(frame).toHaveAccessibleDescription('Scroll sideways for more columns.')
    expect(within(frame).getByRole('table', { name: 'Orders' })).toBeInTheDocument()
  })

  it('is no extra stop for the keyboard when everything fits', async () => {
    withWidth(600)
    mount(table)
    expect(await screen.findByRole('table', { name: 'Orders' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Orders' })).not.toBeInTheDocument()
  })
})

describe('parameters', () => {
  it('say who changed them and when', async () => {
    const client = createSimClient()
    client.demo!.actAs('ADMIN01')
    const { approvalId } = await must(client, 'PARAMETER_UPDATE', { key: 'risk.largeCash.idr', value: '400000000.00', reason: 'New policy' })
    client.demo!.actAs('ADMIN02')
    await must(client, 'APPROVE', { approvalId: approvalId! })
    openApp('/admin', client)
    const { parameters } = (await client.read('params/{set}', { set: 'parameters' })) as unknown as { parameters: { key: string; updatedBy: unknown; updatedAt: unknown }[] }
    expect(parameters.every((parameter) => 'updatedBy' in parameter && 'updatedAt' in parameter)).toBe(true)
    const changed = parameters.find(({ key }) => key === 'risk.largeCash.idr')!
    expect(changed.updatedAt).toBeTruthy()
    const name = client.demo!.users().find(({ userId }) => userId === changed.updatedBy)!.name
    expect(await screen.findByText(new RegExp(`^Changed by ${name}, `))).toBeInTheDocument()
  })
})
