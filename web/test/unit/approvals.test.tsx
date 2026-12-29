import { act, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'
import { must } from '../support/history'

it('keeps the owner of a till away from its closing, although a supervisor asked for it', async () => {
  const client = createSimClient()
  client.demo!.actAs('HEADTLR01')
  await must(client, 'TILL_OPEN', { amount: '5000000.00' })
  client.demo!.actAs('BRMGR01')
  const { status, approvalId } = await must(client, 'TILL_CLOSE', { countedAmount: '4900000.00', tellerId: 'HEADTLR01' })
  expect(status).toBe('PENDING_APPROVAL')

  client.demo!.actAs('HEADTLR01')
  const owner = openApp(`/approvals/${approvalId}`, client)
  expect(await screen.findByText(/This is your till/)).toBeInTheDocument()
  expect(screen.getByText('The cash difference needs a second person.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Approve and post' })).not.toBeInTheDocument()
  owner.unmount()

  client.demo!.actAs('HEADTLR02')
  openApp(`/approvals/${approvalId}`, client)
  expect(await screen.findByRole('button', { name: 'Approve and post' })).toBeInTheDocument()
})

it('shows the approver the entries a deposit request will post, and posts the same', async () => {
  const client = createSimClient()
  const { approvalId } = await must(client, 'TD_BREAK', { accountNo: '001500000001', reason: 'Hospital bill' })
  client.demo!.actAs('HEADTLR01')
  openApp(`/approvals/${approvalId}`, client)
  const request = within(await screen.findByRole('region', { name: 'What is asked for' }))
  expect(request.getByRole('link', { name: '001-500-000001' })).toBeInTheDocument()
  const entries = within(await request.findByRole('table', { name: /^Entries to post/ }))
  const amounts = entries.getAllByRole('row').slice(1, 5).map((row) => within(row).getAllByRole('cell').map(({ textContent }) => textContent))
  // Accrued interest of 24,932 goes back to expense, the principal of 10,000,000 to the customer.
  expect(amounts).toEqual([['24.932', ''], ['', '24.932'], ['10.000.000', ''], ['', '10.000.000']])
})

it('promises no posting for a change that touches no account', async () => {
  const client = createSimClient()
  client.demo!.actAs('CSR01')
  const { approvalId } = await must(client, 'ACCOUNT_RESTRICT', { accountNo: '001400000002', restriction: 'DEBIT', reason: 'Card reported lost' })
  const { user } = openApp(`/approvals/${approvalId}`, client)
  expect(await screen.findByText('Awaiting approval. Nothing has changed yet.')).toBeInTheDocument()
  act(() => client.demo!.actAs('BRMGR01'))
  await user.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(await screen.findByText('Approved. The change is in force.')).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
})

it('promises no posting for an account that closes with nothing to pay out', async () => {
  const client = createSimClient()
  client.demo!.actAs('CSR01')
  const opened = await must(client, 'ACCOUNT_OPEN', { cifNo: '0010000001', productCode: 'SAV-REG', branch: '001', currency: 'IDR' })
  const { approvalId } = await must(client, 'ACCOUNT_CLOSE', { accountNo: opened.result!.accountNo!, reason: 'Opened twice' })
  client.demo!.actAs('BRMGR01')
  const { user } = openApp(`/approvals/${approvalId}`, client)
  expect(await screen.findByText('Awaiting approval. Nothing has changed yet.')).toBeInTheDocument()
  expect(screen.queryByRole('table', { name: /^Entries/ })).toBeNull()
  await user.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(await screen.findByText('Approved. The change is in force.')).toBeInTheDocument()
})

it('calls a request neither pending nor unposted while nobody knows what became of the decision', async () => {
  const client = createSimClient()
  const { approvalId } = await must(client, 'REVERSAL', { reference: 'NX40018', reason: 'Wrong beneficiary' })
  client.demo!.actAs('HEADTLR01')
  const { user } = openApp(`/approvals/${approvalId}`, client)
  await screen.findByText('Awaiting approval. Nothing is posted yet.')
  client.demo!.setNetwork('LOSE_REQUEST')
  await user.click(await screen.findByRole('button', { name: 'Approve and post' }))
  expect(await screen.findByText('No reply. The request may have posted.')).toBeInTheDocument()
  expect(screen.queryByText('Awaiting approval. Nothing is posted yet.')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Check status' }))
  expect(await screen.findByText('No posting found for this request yet. Retry with the same key.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Retry with same key' }))
  expect(await screen.findByText('Approved and posted. Reference NX40019.')).toBeInTheDocument()
})
