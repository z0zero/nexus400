import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { BankClient } from '@/data/client'
import { QueryCache } from '@/data/query'
import { createSimClient } from '@/data/sim-client'
import { navigate } from '@/lib/router'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'
import { openServer, PASSWORD } from '../support/server'

const DINA = '001400000001'
const RAKA = '001400000002'
const go = (path: string) => act(() => navigate(path))
const transfer = { fromAccountNo: DINA, toAccountNo: RAKA, amount: '1000000.00' }

/** The figures of a statement that adds up in front of the reader: its terms and the sum below them. */
const figures = async (title: string) => {
  const section = (await screen.findByRole('heading', { level: 2, name: title })).closest('section')!
  await waitFor(() => expect(section.querySelector('dl')).not.toBeNull())
  return [...section.querySelectorAll('dl > div')].map((term) => `${term.getAttribute('data-sign') ?? ''}${term.querySelector('dd')!.textContent}`)
}

describe('an answer whose page was left', () => {
  const answers = (cache: QueryCache, load: (signal: AbortSignal) => Promise<unknown>) => {
    const heard = vi.fn()
    return { heard, leave: cache.watch('key', load, heard) }
  }

  it('is shown at once and replaced when the new one arrives', async () => {
    const cache = new QueryCache()
    const load = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce('before').mockResolvedValueOnce('after')
    const first = answers(cache, load)
    await waitFor(() => expect(cache.read('key')).toEqual({ data: 'before', failure: undefined, fetching: false }))
    first.leave()
    answers(cache, load)
    expect(cache.read('key')).toEqual({ data: 'before', failure: undefined, fetching: true })
    await waitFor(() => expect(cache.read('key')).toEqual({ data: 'after', failure: undefined, fetching: false }))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('is read once for everybody who looks at it', async () => {
    const cache = new QueryCache()
    const load = vi.fn<() => Promise<unknown>>().mockResolvedValue('answer')
    answers(cache, load)
    const second = answers(cache, load)
    await waitFor(() => expect(cache.read('key').fetching).toBe(false))
    second.leave()
    answers(cache, load)
    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe('a page that is opened again', () => {
  it('shows an approver the request that somebody else made in the meantime', async () => {
    const server = openServer()
    await server.client.login!.signIn('HEADTLR01', PASSWORD)
    openApp('/approvals', server.client)
    expect(await screen.findByRole('heading', { name: 'No approval requests' })).toBeInTheDocument()
    go(`/accounts/${DINA}`)
    await screen.findByRole('heading', { level: 1, name: /001-400-000001/ })

    const teller = server.bank.demo!.senderAs('TELLER01')
    const { reference } = await must(teller, 'TRANSFER_INTERNAL', transfer)
    await must(teller, 'REVERSAL', { reference: reference!, reason: 'Wrong beneficiary' })
    go('/approvals')
    expect(await screen.findByText('AP1')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'No approval requests' })).toBeNull()
    expect(screen.queryByText('No request is waiting.')).toBeNull()
  })

  it('shows the balance that somebody else left behind', async () => {
    const client = createSimClient()
    openApp(`/accounts/${DINA}`, client)
    expect(await figures('Position')).toEqual(['13.150.000', '+300.000', '−950.000', '=12.500.000'])
    go('/approvals')
    await screen.findByRole('heading', { name: 'No approval requests' })
    await must(client.demo!.senderAs('TELLER02'), 'TRANSFER_INTERNAL', transfer)
    go(`/accounts/${DINA}`)
    await waitFor(async () => expect(await figures('Position')).toEqual(['13.150.000', '+300.000', '−1.950.000', '=11.500.000']))
  })

  it('names the business day that began in the meantime, on the page and above it', async () => {
    const server = openServer()
    await server.client.login!.signIn('AUDITOR01', PASSWORD)
    openApp('/journal', server.client)
    const strip = within(await screen.findByRole('region', { name: 'Session and business day' }))
    expect(await strip.findByText(/30 Jan 2026/)).toBeInTheDocument()
    server.bank.demo!.actAs('TELLER01')
    await closeDays(server.bank, 1)
    go('/')
    expect(await strip.findByText(/2 Feb 2026/)).toBeInTheDocument()
    const day = (await screen.findByRole('heading', { name: 'Business day' })).closest('section')!
    expect(day).toHaveTextContent('Business date2 Feb 2026')
  })
})

describe('a list that grows', () => {
  it('reads only the accounts that are new in it', async () => {
    const bank = createSimClient()
    bank.demo!.actAs('BACKOFC01')
    const read: string[] = []
    const client: BankClient = {
      ...bank,
      read: (resource, params, signal) => {
        if (resource === 'accounts/{accountNo}') read.push((params as unknown as { accountNo: string }).accountNo)
        return bank.read(resource, params, signal)
      },
    }
    const { user, container } = openApp('/payments/payroll', client)
    const lines = await waitFor(() => {
      const box = container.querySelector('#payroll-lines')
      if (!box) throw new Error('The page has not opened yet')
      return box
    })
    await user.type(lines, `${DINA};1000000`)
    expect(await screen.findByText('Dina Laras')).toBeInTheDocument()
    await user.type(lines, `{Enter}${RAKA};1000000`)
    expect(await screen.findByText('Raka Putra')).toBeInTheDocument()
    expect(read).toEqual([DINA, RAKA])
  })
})

describe('a request whose answer was lost', () => {
  it('is followed by what the bank knows, on the page behind it as well', async () => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    const { user } = openApp(`/accounts/${DINA}`, client)
    await user.click(await screen.findByRole('button', { name: 'Place hold' }))
    await user.type(await screen.findByLabelText('Amount, IDR'), '1500000')
    await user.type(screen.getByLabelText('Reason'), 'Court order')
    act(() => client.demo!.setNetwork('LOSE_REPLY'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Place hold' }))
    expect(await screen.findByRole('group', { name: 'No reply from the server' })).toHaveFocus()
    await waitFor(async () => expect(await figures('Available')).toEqual(['12.500.000', '−1.500.000', '−0', '=11.000.000']))
    expect(screen.getByRole('group', { name: 'No reply from the server' })).toHaveFocus()
  })
})
