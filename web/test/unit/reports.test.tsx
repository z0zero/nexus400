import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { add } from '@/lib/money'
import { REPORTS } from '@/pages/reports/catalog'
import { ageOf, ageRows, bucketOf, readDay, readOpenItems, totalsOf, type DayTotals, type ExceptionItem, type SuspenseItem } from '@/pages/reports/rules'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'

afterEach(() => vi.restoreAllMocks())

const as = (userId: string) => {
  const client = createSimClient()
  client.demo!.actAs(userId)
  return client
}

describe('the totals of a day', () => {
  it('are the same whether the bank adds them up or the page does', async () => {
    const client = createSimClient()
    await must(client, 'FX_DEAL', { fromAccountNo: '001420000001', toAccountNo: '001400000001', foreignAmount: '100.00' })
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '002400000001', amount: '750000.00' })
    for (const branch of [undefined, '001', '002']) {
      const today = (await readDay(client, { branch })) as DayTotals
      const added = (await readDay(client, { businessDate: '2026-01-30', branch })) as DayTotals
      expect({ ...added, byType: new Set(added.byType), byChannel: new Set(added.byChannel) }).toEqual({ ...today, byType: new Set(today.byType), byChannel: new Set(today.byChannel) })
    }
  })

  it('are 105,200,000 in seven journals on the seed date', async () => {
    const day = (await readDay(createSimClient(), { businessDate: '2026-01-30' })) as DayTotals
    // One till of 100,000,000 and six transfers of 5,200,000 together
    expect(day).toMatchObject({ count: 7, values: [{ currency: 'IDR', amount: '105200000.00' }] })
    expect(day.byType).toEqual([
      { txnCode: 'TIL', journalCount: 1, values: [{ currency: 'IDR', amount: '100000000.00' }] },
      { txnCode: 'TRF', journalCount: 6, values: [{ currency: 'IDR', amount: '5200000.00' }] },
    ])
  })

  it('are not read journal by journal for a day that is too long', async () => {
    const client = createSimClient()
    const read = vi.spyOn(client, 'read').mockResolvedValue({ page: 0, size: 1, total: 5001, items: [] } as never)
    expect(await readDay(client, { businessDate: '2026-01-29' })).toEqual({ tooMany: 5001 })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('keeps currencies apart', () => {
    const journal = (currency: string, amount: string) => ({ currency, amount, txnCode: 'TRF', channel: 'WEB' }) as never
    expect(totalsOf([journal('USD', '10.00'), journal('IDR', '5000.00'), journal('USD', '2.50')]).values).toEqual([
      { currency: 'IDR', amount: '5000.00' },
      { currency: 'USD', amount: '12.50' },
    ])
  })
})

describe('the age of open items', () => {
  it('counts calendar days and never goes below today', () => {
    expect(ageOf('2026-01-30', '2026-02-02')).toBe(3)
    expect(ageOf('2026-02-02', '2026-01-30')).toBe(0)
    expect([0, 1, 7, 8, 30, 31].map(bucketOf)).toEqual(['TODAY', 'FROM_1_TO_7', 'FROM_1_TO_7', 'FROM_8_TO_30', 'FROM_8_TO_30', 'OVER_30'])
  })

  it('adds the suspense of each group and counts the exceptions', () => {
    const item = (businessDate: string, amount: string) => ({ businessDate, amount }) as SuspenseItem
    const rows = ageRows([item('2026-01-30', '100.00'), item('2026-01-27', '250.50'), item('2026-01-23', '49.50')], [{ businessDate: '2025-12-30' } as ExceptionItem], '2026-01-30')
    expect(rows).toEqual([
      { bucket: 'TODAY', suspense: 1, amount: '100.00', exceptions: 0 },
      { bucket: 'FROM_1_TO_7', suspense: 2, amount: '300.00', exceptions: 0 },
      { bucket: 'FROM_8_TO_30', suspense: 0, amount: '0.00', exceptions: 0 },
      { bucket: 'OVER_30', suspense: 0, amount: '0.00', exceptions: 1 },
    ])
  })

  it('takes a cash difference from the day it was found', async () => {
    const client = createSimClient()
    await must(client, 'TILL_CLOSE', { countedAmount: '99950000.00' })
    await closeDays(client, 1)
    client.demo!.actAs('BACKOFC01')
    const { exceptions, suspense } = await readOpenItems(client, {})
    expect(suspense).toEqual([])
    expect(exceptions.map(({ type, amount, businessDate }) => ({ type, amount, businessDate }))).toEqual([{ type: 'CASH_DIFFERENCE', amount: '50000.00', businessDate: '2026-01-30' }])
  })
})

describe('the report pages', () => {
  it('offer each role what it may read and name who reads the rest', async () => {
    await openApp('/reports', as('BRMGR01'))
    expect(await screen.findByRole('link', { name: 'Balance sheet' })).toHaveAttribute('href', '#/reports/balance-sheet')
    expect(screen.queryByRole('link', { name: 'Ageing of open items' })).not.toBeInTheDocument()
    expect(screen.getByText(/^Can be opened by: .*back office/)).toBeInTheDocument()
    expect(REPORTS).toHaveLength(6)
  })

  it('show a balance sheet whose sides are equal', async () => {
    const client = as('FINANCE01')
    const { sections } = await client.read('reports/balance-sheet', {})
    // 101,522,000,000 = 946,874,932 + 100,575,125,068
    expect(add(sections[0]!.totalLiabilities, sections[0]!.totalEquity)).toBe('101522000000.00')
    expect(sections[0]!.totalAssets).toBe('101522000000.00')
    await openApp('/reports/balance-sheet', client)
    const assets = await screen.findByRole('table', { name: 'Assets, IDR' })
    expect(within(assets).getByRole('row', { name: /Total assets/ })).toHaveTextContent('101.522.000.000')
    expect(within(assets).getByRole('link', { name: /1010/ })).toHaveAttribute('href', '#/ledger/1010?from=2026-01-01&to=2026-01-30')
    expect(within(screen.getByRole('table', { name: 'Liabilities and equity, IDR' })).getByRole('row', { name: /Total liabilities and equity/ })).toHaveTextContent('101.522.000.000')
  })

  it('write the balance sheet to a file with plain decimals', async () => {
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (blobs.push(blob as Blob), 'blob:report'))
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const { user } = await openApp('/reports/balance-sheet', as('FINANCE01'))
    await screen.findByRole('table', { name: 'Assets, IDR' })
    await user.click(screen.getByRole('button', { name: 'Download CSV' }))
    await waitFor(() => expect(blobs).toHaveLength(1))
    const text = await blobs[0]!.text()
    expect(text).toContain('IDR,Assets,1010,Vault cash,8410000000.00\r\n')
    expect(text).toContain('IDR,Equity,,Result not yet closed,-24932.00\r\n')
  })

  it('write open items and the branch report as the page shows them, in the language of the reader', async () => {
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (blobs.push(blob as Blob), 'blob:report'))
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const client = createSimClient()
    client.demo!.actAs('SVCCHNL')
    await must(client, 'INCOMING_CREDIT', { rail: 'BIFAST', toAccountNo: '009400000009', amount: '1250000.00', senderBank: 'BANK-C', senderName: 'Toko Sinar Abadi' }, 'RAIL')
    client.demo!.actAs('TELLER01')
    await must(client, 'TILL_CLOSE', { countedAmount: '99950000.00' })
    client.demo!.actAs('FINANCE01')
    const { user } = openApp('/reports/ageing', client)
    await screen.findByRole('table', { name: 'Exceptions' })
    await user.click(screen.getByRole('button', { name: 'Download CSV' }))
    await waitFor(() => expect(blobs).toHaveLength(1))
    const items = await blobs[0]!.text()
    expect(items).toMatch(/Suspense items,SU1,2026-01-30,0,IDR,1250000\.00,NX\d+,"Toko Sinar Abadi, 009400000009, Account not found\."/)
    expect(items).not.toContain('ACCOUNT_NOT_FOUND')
    window.location.hash = '/reports/branch'
    await screen.findByRole('table', { name: 'Deposit balances per currency' })
    await user.click(screen.getByRole('button', { name: 'Download CSV' }))
    await waitFor(() => expect(blobs).toHaveLength(2))
    const branch = await blobs[1]!.text()
    expect(branch).toMatch(/Deposits today,,,\d+,IDR,\d+\.00,\d+\.00,\d+\.00,\d+\.00,,/)
    expect(branch).toContain('Loans by arrears,,No arrears,1,IDR,,,,12000000.00,0.00,')
    expect(branch).toContain('Loans by branch,Bandung,,1,IDR,,,,12000000.00,,')
    window.location.hash = '/reports/income-statement'
    await screen.findByRole('heading', { level: 1, name: 'Income statement' })
    await user.click(await screen.findByRole('button', { name: 'Download CSV' }))
    await waitFor(() => expect(blobs).toHaveLength(3))
    expect(await blobs[2]!.text()).toMatch(/IDR,Net result,,Net result,-?\d+\.00\r\n/)
  })

  it('say today for an item that has no age yet', async () => {
    const client = createSimClient()
    await must(client, 'TILL_CLOSE', { countedAmount: '99950000.00' })
    client.demo!.actAs('FINANCE01')
    openApp('/reports/ageing', client)
    const items = await screen.findByRole('table', { name: 'Exceptions' })
    expect(within(items).getAllByRole('row')[1]).toHaveTextContent(/^Today/)
    expect(await screen.findByText('0 suspense items and 1 exception open, all since today.')).toBeInTheDocument()
  })

  it('show no heading for income that a currency does not have', async () => {
    openApp('/reports/income-statement', as('FINANCE01'))
    const table = await screen.findByRole('table', { name: 'Income statement, IDR' })
    const headings = within(table).getAllByRole('rowheader').map(({ textContent }) => textContent)
    expect(headings).toContain('Total income')
    expect(headings).not.toContain('Income')
    expect(headings).toContain('Expenses')
    window.location.hash = '/reports/balance-sheet'
    // No equity account in dollars, but the result of the year still belongs under the heading.
    const dollars = await screen.findByRole('table', { name: 'Liabilities and equity, USD' })
    expect(within(dollars).getByRole('rowheader', { name: 'Equity' })).toBeInTheDocument()
  })

  it('say why a date has no journal', async () => {
    openApp('/reports/day?date=2026-01-25', as('FINANCE01'))
    expect(await screen.findByText('The bank is closed on this date. Choose a business day.')).toBeVisible()
    window.location.hash = '/reports/day?branch=003'
    expect(await screen.findByText('Choose another date or branch.')).toBeVisible()
  })
})
