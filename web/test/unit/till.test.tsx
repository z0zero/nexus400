import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import type { BankClient } from '@/data/client'
import { closingLines, depositLines, openingLines, withdrawalLines } from '@/pages/till/postings'
import { balanceTills, cashBook, checkCash, closingVerdict, COUNT_FIELD, EMPTY_CASH, fewestNotes, type Till } from '@/pages/till/rules'
import { openApp, setWidth } from '../support/app'
import { must } from '../support/history'
import { posted, previewed } from '../support/lines'

const DINA = '001400000001'
const RAKA = '001400000002'
const BIMA = '002400000001'

const accountOf = (client: BankClient, accountNo: string) => client.read('accounts/{accountNo}', { accountNo })
const sessionsOf = async (client: BankClient, user: string) => (await client.read('tills', { user, size: 100 })).items
async function openTillOf(client: BankClient, user: string): Promise<Till> {
  const till = (await sessionsOf(client, user)).find(({ status }) => status === 'OPEN')
  if (!till) throw new Error(`${user} has no open till`)
  return till
}

describe('entries shown before posting', () => {
  it('opens a till from the vault', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER02')
    const { reference } = await must(client, 'TILL_OPEN', { amount: '20000000.00' })
    const expected = ['D 001 1020 20000000.00', 'C 001 1010 20000000.00']
    expect(previewed(openingLines('001', '20000000.00'))).toEqual(expected)
    expect(await posted(client, reference)).toEqual(expected)
  })

  it('credits a deposit at the own branch and at another one', async () => {
    const client = createSimClient()
    const here = await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '2750000.00' })
    const elsewhere = await must(client, 'CASH_DEPOSIT', { accountNo: BIMA, amount: '400000.00' })
    expect(previewed(depositLines('001', await accountOf(client, DINA), '2750000.00'))).toEqual(['D 001 1020 2750000.00', `C 001 2010 ${DINA} 2750000.00`])
    expect(await posted(client, here.reference)).toEqual(['D 001 1020 2750000.00', `C 001 2010 ${DINA} 2750000.00`])
    // Jakarta receives a deposit in Bandung: Bandung owes it to Jakarta over the inter-branch account.
    const interBranch = ['D 001 1020 400000.00', `C 002 2010 ${BIMA} 400000.00`, 'C 001 1900 400000.00', 'D 002 1900 400000.00']
    expect(previewed(depositLines('001', await accountOf(client, BIMA), '400000.00'))).toEqual(interBranch)
    expect(await posted(client, elsewhere.reference)).toEqual(interBranch)
  })

  it('debits a withdrawal at another branch', async () => {
    const client = createSimClient()
    const { reference } = await must(client, 'CASH_WITHDRAWAL', { accountNo: BIMA, amount: '1250000.00' })
    const expected = [`D 002 2010 ${BIMA} 1250000.00`, 'C 001 1020 1250000.00', 'D 001 1900 1250000.00', 'C 002 1900 1250000.00']
    expect(previewed(withdrawalLines('001', await accountOf(client, BIMA), '1250000.00'))).toEqual(expected)
    expect(await posted(client, reference)).toEqual(expected)
  })

  it.each([
    ['a shortage', '99950000.00', ['D 001 1010 99950000.00', 'D 001 5030 50000.00', 'C 001 1020 100000000.00']],
    ['an overage', '100000500.00', ['D 001 1010 100000500.00', 'C 001 1020 100000000.00', 'C 001 4040 500.00']],
    ['a match', '100000000.00', ['D 001 1010 100000000.00', 'C 001 1020 100000000.00']],
  ])('closes with %s', async (_, counted, expected) => {
    const client = createSimClient()
    const { reference } = await must(client, 'TILL_CLOSE', { countedAmount: counted })
    expect(previewed(closingLines('001', counted, '100000000.00'))).toEqual(expected)
    expect(await posted(client, reference)).toEqual(expected)
  })
})

describe('what a difference means', () => {
  it('adds up the differences of the day and agrees with the engine on who has to approve', async () => {
    const client = createSimClient()
    const first = await openTillOf(client, 'TELLER01')
    const verdict = async (counted: string) => closingVerdict({ counted, till: await openTillOf(client, 'TELLER01'), sessions: await sessionsOf(client, 'TELLER01'), role: 'TELLER', own: true })
    // 100.000 is the daily limit of a teller, and exactly the limit is still inside it.
    expect(closingVerdict({ counted: '99900000.00', till: first, sessions: [first], role: 'TELLER', own: true })).toEqual({ difference: '-100000.00', size: '100000.00', earlier: '0.00', limit: '100000.00', needsApproval: false })
    expect((await verdict('99899900.00')).needsApproval).toBe(true)
    await must(client, 'TILL_CLOSE', { countedAmount: '99940000.00' })

    // 60.000 short before noon. After it 40.000 more fits, 40.100 does not, although it is over and not short.
    await must(client, 'TILL_OPEN', { amount: '10000000.00' })
    expect(await verdict('10040000.00')).toEqual({ difference: '40000.00', size: '40000.00', earlier: '60000.00', limit: '100000.00', needsApproval: false })
    expect(await verdict('10040100.00')).toMatchObject({ earlier: '60000.00', needsApproval: true })
    expect((await must(client, 'TILL_CLOSE', { countedAmount: '10040100.00' })).status).toBe('PENDING_APPROVAL')
  })

  it('always needs a second person on the till of a colleague, except when nothing is missing', async () => {
    const client = createSimClient()
    client.demo!.actAs('HEADTLR01')
    const till = await openTillOf(client, 'TELLER01')
    const verdict = (counted: string) => closingVerdict({ counted, till, sessions: [till], role: 'HEAD_TELLER', own: false }).needsApproval
    expect([verdict('99999900.00'), verdict('100000000.00')]).toEqual([true, false])
    expect((await must(client, 'TILL_CLOSE', { tellerId: 'TELLER01', countedAmount: '99999900.00' })).status).toBe('PENDING_APPROVAL')
  })
})

describe('the count', () => {
  it('suggests the fewest notes', () => {
    // 2.788.800 = 27 x 100.000 + 50.000 + 20.000 + 10.000 + 5.000 + 2.000 + 1.000 + 500 + 200 + 100
    expect(fewestNotes('2788800.00')).toEqual({ 100000: '27', 50000: '1', 20000: '1', 10000: '1', 5000: '1', 2000: '1', 1000: '1', 500: '1', 200: '1', 100: '1' })
    expect(fewestNotes('80000.00')).toEqual({ 50000: '1', 20000: '1', 10000: '1' })
  })

  it('has to match the amount, and a withdrawal must be in the till', async () => {
    const client = createSimClient()
    const [account, till] = [await accountOf(client, RAKA), await openTillOf(client, 'TELLER01')]
    const fields = (draft: Partial<typeof EMPTY_CASH>, limited = till) => checkCash('withdrawal', { ...EMPTY_CASH, account: RAKA, ...draft }, account, limited).map(({ field }) => field)
    expect(fields({ amount: '1250000', pieces: { 100000: '12', 50000: '1' } })).toEqual([])
    expect(fields({ amount: '1250000', pieces: { 100000: '12' } })).toEqual([COUNT_FIELD])
    expect(fields({ amount: '1250050', pieces: { 100000: '12' } })).toEqual(['amount', COUNT_FIELD])
    expect(fields({ amount: '7800100', pieces: { 100000: '78', 100: '1' } })).toEqual(['amount'])
    expect(fields({ amount: '1250000', pieces: { 100000: '12', 50000: '1' } }, { ...till, expectedAmount: '1200000.00' })).toEqual(['amount'])
  })
})

describe('the cash book', () => {
  const journalsOf = async (client: BankClient) => (await client.read('journals', { maker: 'TELLER01', businessDate: '2026-01-30', size: 100 })).items

  it('runs from the opening cash to what should be in the till', async () => {
    const client = createSimClient()
    await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '2750000.00' })
    await must(client, 'CASH_WITHDRAWAL', { accountNo: RAKA, amount: '1250000.00' })
    const { expectedAmount } = await openTillOf(client, 'TELLER01')
    expect(expectedAmount).toBe('101500000.00')
    expect(cashBook(await journalsOf(client), expectedAmount)?.map(({ direction, after }) => [direction, after])).toEqual([
      ['out', '101500000.00'],
      ['in', '102750000.00'],
      ['in', '100000000.00'],
    ])
  })

  it('turns a reversal around and stays silent when a movement is missing', async () => {
    const client = createSimClient()
    const { reference } = await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '300000.00' })
    const request = await must(client, 'REVERSAL', { reference: reference!, reason: 'Wrong customer' })
    client.demo!.actAs('HEADTLR01')
    await must(client, 'APPROVE', { approvalId: request.approvalId! })
    const { expectedAmount } = await openTillOf(client, 'TELLER01')
    expect(expectedAmount).toBe('100000000.00')
    expect(cashBook(await journalsOf(client), expectedAmount)?.map(({ direction, after }) => [direction, after])).toEqual([
      ['out', '100000000.00'],
      ['in', '100300000.00'],
      ['in', '100000000.00'],
    ])
    expect(cashBook(await journalsOf(client), '99700000.00')).toBeUndefined()
  })
})

it('balances the tills of a branch with the general ledger', async () => {
  const client = createSimClient()
  await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '2750000.00' })
  client.demo!.actAs('TELLER02')
  await must(client, 'TILL_OPEN', { amount: '20000000.00' })
  client.demo!.actAs('HEADTLR01')
  const row = (await client.read('reports/branch-cash', { branch: '001' })).rows.find(({ currency }) => currency === 'IDR')!
  // Vault: 2.010.000.000 received, 100.000.000 and 20.000.000 out. Tills: 100.000.000 + 2.750.000 and 20.000.000.
  expect([row.vault, row.tellers, row.total]).toEqual(['1890000000.00', '122750000.00', '2012750000.00'])
  expect(balanceTills((await client.read('tills', { size: 100 })).items, row.tellers)).toEqual({ records: '122750000.00', ledger: '122750000.00', difference: '0.00' })
})

describe('the till pages', () => {
  beforeEach(() => setWidth(1024))
  const pieces = (form: string, note: number) => document.getElementById(`${form}-pieces-${note}`) as HTMLInputElement

  it('posts a counted deposit and shows it with the notes on the receipt', async () => {
    const { user } = openApp('/till/deposit')
    await waitFor(() => expect(document.getElementById('cash-web-account')).toBeInTheDocument())
    await user.type(document.getElementById('cash-web-account')!, '001-400-000001')
    await user.keyboard('{Escape}')
    await user.type(pieces('cash-web', 50000), '3')
    await user.keyboard('{F8}')
    expect(document.getElementById('cash-web-amount')).toHaveValue('150.000')
    await user.keyboard('{Enter}')
    const dialog = within(await screen.findByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Post deposit' }))
    await screen.findByRole('heading', { level: 1, name: 'Cash receipt' })
    // 12.500.000 + 150.000
    await waitFor(() => expect(document.querySelector(`[data-balance="${DINA}"]`)).toHaveTextContent('Rp12.650.000'))
    expect(screen.getByRole('table', { name: 'Denomination, pieces and amount' })).toHaveTextContent('50.0003150.000')
  })

  it('refuses to close uncounted, and takes a counted zero', async () => {
    const { user } = openApp('/till/close')
    await waitFor(() => expect(pieces('till-close', 100000)).toBeInTheDocument())
    await user.click(pieces('till-close', 100000))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(pieces('till-close', 100000)).toHaveAttribute('aria-invalid', 'true'))
    await user.type(pieces('till-close', 100000), '0')
    expect(screen.getByText('Rp100.000.000 is missing.')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog')).toHaveTextContent('Send for approval')
  })

  it('keeps the cash book of a teller with more postings than one page of the list', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER01')
    for (let count = 0; count < 205; count += 1) await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '1000.00' })
    openApp('/till', client)
    expect(await screen.findByText('206 movements, newest first')).toBeInTheDocument()
    expect(within(screen.getByRole('table', { name: 'Cash book' })).getAllByRole('row')[1]).toHaveTextContent('100.205.000')
  })

  it('takes no second count while a closing waits, and warns before cash moves', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER01')
    const { status, approvalId } = await must(client, 'TILL_CLOSE', { countedAmount: '99500000.00' })
    expect(status).toBe('PENDING_APPROVAL')
    const { container, unmount } = openApp('/till/close', client)
    expect(await screen.findByRole('group', { name: 'A closing of this till already waits for approval' })).toHaveTextContent('Counted and sent by Arif Setiadi.')
    expect(screen.getByRole('link', { name: `Open request ${approvalId}` })).toBeInTheDocument()
    expect(container.querySelector('#till-close-pieces-100000')).toBeNull()
    unmount()
    openApp('/till/deposit', client)
    expect(await screen.findByText('The closing waits for approval. Cash that moves now changes its difference.')).toBeInTheDocument()
  })

  it('tells the approver of a closing that cash moved after the request', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER01')
    const { approvalId } = await must(client, 'TILL_CLOSE', { countedAmount: '99500000.00' })
    client.demo!.actAs('HEADTLR01')
    const { unmount } = openApp(`/approvals/${approvalId}`, client)
    expect(await screen.findByText('\u2212Rp500.000')).toBeInTheDocument()
    expect(screen.queryByText(/Cash moved after the request/)).toBeNull()
    unmount()
    client.demo!.actAs('TELLER01')
    await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '1000000.00' })
    client.demo!.actAs('HEADTLR01')
    openApp(`/approvals/${approvalId}`, client)
    expect(await screen.findByText('\u2212Rp1.500.000')).toBeInTheDocument()
    expect(screen.getByText('Cash moved after the request. The difference was Rp500.000 then.')).toBeInTheDocument()
  })

  it('says that a till cannot be opened on a closed day', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER01')
    await must(client, 'TILL_CLOSE', { countedAmount: '100000000.00' })
    client.demo!.actAs('OPER01')
    await must(client, 'BATCH_RUN', (await client.read('system/business-day', {})).requiredBatch)
    client.demo!.actAs('TELLER01')
    openApp('/till', client)
    expect(await screen.findAllByText(/^The business day is not open for posting\./)).toHaveLength(2) // the message line and the note
  })

  it('keeps cash from anyone without a till and says where to open one', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER02')
    openApp('/till/withdrawal', client)
    expect(await screen.findByRole('heading', { name: 'Open your till first' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to your till' })).toHaveAttribute('href', '#/till')
  })
})
