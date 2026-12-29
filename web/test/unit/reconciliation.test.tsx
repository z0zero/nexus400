import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import type { BankClient } from '@/data/client'
import { SimulationEngine } from '@/engine'
import { add } from '@/lib/money'
import { readDetail, readSides, type CheckCode, type SideRow } from '@/pages/reconciliation/rules'
import { openApp } from '../support/app'
import { alterBalance, closeDays, must } from '../support/history'

afterEach(() => vi.restoreAllMocks())

const both = async (client: BankClient, check: CheckCode) => (await readSides(client, { check, left: true, right: true })).rows
const total = (rows: readonly SideRow[], side: 'left' | 'right' | 'difference') => add('0.00', ...rows.map((row) => row[side]!))

/** A bank with work in every check: open till, transfer between branches, order without an answer, suspense, interest and a due loan. */
async function busyBank(engine = SimulationEngine.fromCoreSeed()): Promise<BankClient> {
  const client = createSimClient(engine)
  // The first close is a month end and pays the interest out, the second accrues again.
  await closeDays(client, 2)
  await must(client, 'TILL_OPEN', { amount: '20000000.00' })
  await must(client, 'CASH_DEPOSIT', { accountNo: '001400000001', amount: '750000.00' })
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '002400000001', amount: '500000.00' })
  await client.command('EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: '001400000001', toBank: 'BANK-B', toAccountNo: '7700888', beneficiaryName: 'Synthetic Person', amount: '100000.00' }, { requestKey: 'order-without-answer', channel: 'TELLER' })
  client.demo!.actAs('SVCCHNL')
  await must(client, 'INCOMING_CREDIT', { rail: 'RTGS', toAccountNo: '999999999999', amount: '1250000', senderBank: 'BANK-C', senderName: 'Synthetic Sender' }, 'RAIL')
  client.demo!.actAs('AUDITOR01')
  return client
}

const altered = (accountNo: string, ledgerBalance: string) => alterBalance(SimulationEngine.fromCoreSeed(), accountNo, ledgerBalance)

describe('both sides of a check', () => {
  it('agree in a bank where every check has work', async () => {
    const client = await busyBank()
    for (const check of ['TRIAL_BALANCE', 'INTERBRANCH', 'SUBLEDGER', 'TILL', 'INTEREST_PAYABLE', 'CLEARING', 'SUSPENSE'] as const) {
      const rows = await both(client, check)
      expect(rows.length, check).toBeGreaterThan(0)
      expect(rows.every(({ difference }) => difference === '0.00'), check).toBe(true)
    }
    // 20,000,000 opened and 750,000 paid in
    expect(await both(client, 'TILL')).toEqual([{ branch: '001', currency: 'IDR', left: '20750000.00', right: '20750000.00', difference: '0.00' }])
    expect(await both(client, 'SUSPENSE')).toMatchObject([{ branch: '000', left: '1250000.00', right: '1250000.00' }])
    expect(await both(client, 'CLEARING')).toMatchObject([{ branch: '000', left: '100000.00' }])
  })

  it('show the difference the run finds', async () => {
    // 12,500,000 became 12,500,007 without a journal
    const client = createSimClient(altered('001400000001', '12500007.00'))
    client.demo!.actAs('OPER01')
    const { result } = await must(client, 'RECONCILE', {})
    client.demo!.actAs('AUDITOR01')
    const run = (await client.read('recon/runs', {})).items[0]!
    expect(result).toBeTruthy()
    expect(run.checks.find(({ check }) => check === 'SUBLEDGER')).toMatchObject({ result: 'FAIL', difference: '7.00' })
    const rows = await both(client, 'SUBLEDGER')
    expect(rows.filter(({ difference }) => difference !== '0.00')).toEqual([{ branch: '001', gl: '2010', currency: 'IDR', left: '31900007.00', right: '31900000.00', difference: '7.00' }])
    expect(total(rows, 'difference')).toBe('7.00')
  })

  it('leave out a side the reader may not see', async () => {
    const client = createSimClient()
    expect((await readSides(client, { check: 'SUBLEDGER', left: true, right: false })).rows).toContainEqual({ branch: '001', gl: '1200', currency: 'IDR', left: '12000000.00' })
    client.demo!.actAs('FINANCE01')
    // Interest the seed has accrued on its term deposit: 24,932
    expect((await readSides(client, { check: 'INTEREST_PAYABLE', left: false, right: true })).rows).toEqual([{ branch: '001', currency: 'IDR', right: '24932.00' }])
  })

  it('leave out the accounts of a bank that has too many', async () => {
    const client = createSimClient()
    client.demo!.actAs('FINANCE01')
    const read = client.read.bind(client)
    vi.spyOn(client, 'read').mockImplementation(((resource: 'accounts', params: object) => (resource === 'accounts' ? Promise.resolve({ page: 0, size: 1, total: 5001, items: [] }) : read(resource, params))) as never)
    const { rows, tooMany } = await readSides(client, { check: 'INTEREST_PAYABLE', left: true, right: true })
    expect(tooMany).toBe(true)
    expect(rows).toEqual([{ branch: '001', currency: 'IDR', right: '24932.00' }])
  })
})

describe('the words of the bank', () => {
  it('are read back, so that both languages can say them', () => {
    expect(readDetail('001/1020/IDR differs by 5.00')).toEqual({ kind: 'differs', branch: '001', gl: '1020', currency: 'IDR', amount: '5.00' })
    expect(readDetail('002/USD differs by 0.50')).toEqual({ kind: 'differs', branch: '002', currency: 'USD', amount: '0.50' })
    expect(readDetail('IDR differs by 100.00')).toEqual({ kind: 'differs', currency: 'IDR', amount: '100.00' })
    expect(readDetail('Shortage at till close by TELLER01')).toEqual({ kind: 'shortage', userId: 'TELLER01' })
    expect(readDetail('BI-FAST did not confirm PO1')).toEqual({ kind: 'silent', rail: 'BI-FAST', order: 'PO1' })
    expect(readDetail('Something new')).toBeUndefined()
    // The same in the words of the server.
    expect(readDetail('Till of TELLER01 is short')).toEqual({ kind: 'shortage', userId: 'TELLER01' })
    expect(readDetail('Till of TELLER01 is over')).toEqual({ kind: 'overage', userId: 'TELLER01' })
    expect(readDetail('No answer from BIFAST.', 'PO1')).toEqual({ kind: 'silent', rail: 'BI-FAST', order: 'PO1' })
    expect(readDetail('Reconciliation differs by 100.00')).toEqual({ kind: 'differsInTotal', amount: '100.00' })
  })

  it('come from the engine in exactly these forms', async () => {
    const client = await busyBank()
    const { items } = await client.read('recon/exceptions', {})
    expect(items.length).toBeGreaterThan(0)
    for (const { detail } of items) expect(readDetail(detail), detail).toBeDefined()
  })
})

describe('the reconciliation page', () => {
  it('explains a failed check and closes its exception with a reason', async () => {
    const client = createSimClient(altered('001400000001', '12500007.00'))
    client.demo!.actAs('BACKOFC01')
    const { user } = await openApp('/reconciliation', client)
    await user.click(await screen.findByRole('button', { name: 'Run checks now' }))
    await user.click(await screen.findByRole('button', { name: 'Open Accounts' }))
    const check = await screen.findByRole('dialog', { name: 'Accounts' })
    expect(within(check).getByText('Bandung, GL 2010, IDR differs by 7')).toBeInTheDocument()
    expect(within(check).getByText('The ledger side can be read by: finance or auditor.')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(await screen.findByText('EX1'))
    const dialog = await screen.findByRole('dialog', { name: 'Exception EX1' })
    await user.click(within(dialog).getByRole('button', { name: 'Resolve exception' }))
    expect(within(dialog).getByText('Enter a reason.')).toBeInTheDocument()
    await user.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Balance corrected by support{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect((await client.read('recon/exceptions', { status: 'RESOLVED' })).items).toMatchObject([{ exceptionId: 'EX1', resolvedBy: 'BACKOFC01', resolutionNote: 'Balance corrected by support' }])
    await user.click(screen.getByRole('radio', { name: 'Resolved' }))
    expect(await screen.findByText('Balance corrected by support')).toBeInTheDocument()
  })

  it('asks only those to run the checks who may, and offers them to everybody else', async () => {
    const client = createSimClient(SimulationEngine.fromCoreSeed())
    client.demo!.actAs('FINANCE01')
    const { user } = await openApp('/reconciliation', client)
    expect(await screen.findByText('The checks are run by: back office or operator. End of day also runs them.')).toBeInTheDocument()
    expect(screen.queryByText(/Run the checks/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run checks now' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Act as .*, Operator$/ }))
    expect(await screen.findByRole('button', { name: 'Run checks now' })).toBeInTheDocument()
    expect(screen.getByText('Run the checks now. End of day also runs them.')).toBeInTheDocument()
  })

  it('leads from a cash difference to its journal, and explains an exception without a reason', async () => {
    const client = createSimClient()
    await must(client, 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: '001400000001', toBank: 'BANK-B', toAccountNo: '7700888', beneficiaryName: 'Synthetic Person', amount: '100000.00' })
    const closing = await must(client, 'TILL_CLOSE', { countedAmount: '99897500.00' })
    client.demo!.actAs('HEADTLR01')
    const { reference } = await must(client, 'APPROVE', { approvalId: closing.approvalId! })
    client.demo!.actAs('BACKOFC01')
    const { approvalId } = await must(client, 'ORDER_RESOLVE', { orderId: 'PO1', outcome: 'SETTLED' })
    client.demo!.actAs('BACKOFC02')
    await must(client, 'APPROVE', { approvalId: approvalId! })

    openApp('/reconciliation?exception=EX2', client)
    const difference = await screen.findByRole('dialog', { name: 'Exception EX2' })
    expect(within(difference).getByRole('link', { name: 'Open journal' })).toHaveAttribute('href', `#/journal/${reference}`)
    window.location.hash = '/reconciliation?exception=EX1&exceptions=resolved'
    const order = await screen.findByRole('dialog', { name: 'Exception EX1' })
    expect(within(order).getByText('Closed with its payment order')).toBeInTheDocument()
  })

  it('opens an exception and an old run with the keyboard and returns to them', async () => {
    const client = createSimClient(altered('001400000001', '12500007.00'))
    client.demo!.actAs('BACKOFC01')
    await must(client, 'RECONCILE', {})
    await must(client, 'RECONCILE', {})
    const [, first] = (await client.read('recon/runs', {})).items
    const { user } = openApp('/reconciliation', client)
    const exception = await screen.findByRole('button', { name: 'EX1' })
    exception.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: 'Exception EX1' })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'EX1' })).toHaveFocus())
    screen.getByRole('button', { name: first!.reconId }).focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText(new RegExp(`^Run ${first!.reconId} of .*, not the latest one`))).toBeVisible()
  })

  it('shows an old run and an old exception from their address, however many came after', async () => {
    const client = createSimClient(altered('001400000001', '12500007.00'))
    client.demo!.actAs('BACKOFC01')
    await must(client, 'RECONCILE', {})
    for (let run = 0; run < 11; run += 1) await must(client, 'RECONCILE', {})
    const first = (await client.read('recon/runs', { page: 11, size: 1 })).items[0]!.reconId
    openApp(`/reconciliation?run=${first}`, client)
    expect(await screen.findByText(new RegExp(`^Run ${first} of .*, not the latest one`))).toBeVisible()
    window.location.hash = '/reconciliation?run=RC999'
    expect(await screen.findByText('There is no run RC999. This is the latest one.')).toBeVisible()
    window.location.hash = '/reconciliation?exception=EX1'
    expect(await screen.findByRole('dialog', { name: 'Exception EX1' })).toBeVisible()
  })
})
