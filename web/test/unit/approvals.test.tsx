import { screen } from '@testing-library/react'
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
