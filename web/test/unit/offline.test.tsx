import { screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'

/** Opens a page as someone whose commands can lose the network, while everything already read stays on the screen. */
async function open(userId: string, path: string, prepare?: (client: BankClient) => Promise<unknown>) {
  const bank = createSimClient()
  await prepare?.(bank)
  bank.demo!.actAs(userId)
  let online = true
  const client: BankClient = { ...bank, command: async (operation, payload, options) => (online ? bank.command(operation, payload, options) : { kind: 'NOT_SENT' }) }
  return { ...openApp(path, client), away: () => (online = false), back: () => (online = true) }
}
const offline = () => screen.findByRole('group', { name: 'No network connection' })

it('keeps the end of day in its dialog until the network is back', async () => {
  const { user, away, back } = await open('OPER01', '/batch', (client) => client.demo!.senderAs('TELLER01').command('TILL_CLOSE', { countedAmount: '100000000.00' }, { requestKey: 'offline-till-close', channel: 'TELLER' }))
  await user.click(await screen.findByRole('button', { name: /Run end of day/ }))
  away()
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Run end of day/ }))
  const notice = await offline()
  back()
  await user.click(within(notice).getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Day closed')).toBeTruthy()
})

it('keeps the new value of a parameter until the network is back', async () => {
  const { user, away, back } = await open('ADMIN01', '/admin')
  await user.click(await screen.findByRole('button', { name: 'Change Large cash' }))
  await user.type(await screen.findByRole('textbox', { name: /New value/ }), '400.000.000')
  await user.type(screen.getByRole('textbox', { name: /Reason/ }), 'New policy')
  away()
  await user.click(screen.getByRole('button', { name: 'Send for approval' }))
  const notice = await offline()
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: /New value/ }).value).toBe('400.000.000')
  back()
  await user.click(within(notice).getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/AP1/)).toBeTruthy()
})

it('keeps the note of a risk decision until the network is back', async () => {
  const { user, away, back } = await open('BACKOFC01', '/risk/RF1', (client) =>
    client.demo!.senderAs().command('TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, { requestKey: 'offline-high-risk', channel: 'MOBILE' }),
  )
  await user.click(await screen.findByRole('radio', { name: /Clear/ }))
  await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Contract seen')
  away()
  await user.keyboard('{Enter}')
  const notice = await offline()
  back()
  await user.click(within(notice).getByRole('button', { name: 'Try again' }))
  expect((await screen.findAllByText('Contract seen')).length).toBeGreaterThan(0)
  expect(screen.queryByRole('radio')).toBeNull()
})

it('leaves the focus with a lost answer when the page cannot be read again either', async () => {
  const bank = createSimClient()
  await bank.demo!.senderAs().command('TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, { requestKey: 'offline-high-risk', channel: 'MOBILE' })
  bank.demo!.actAs('BACKOFC01')
  const client: BankClient = {
    ...bank,
    command: async () => {
      bank.demo!.setNetwork('OFFLINE')
      return { kind: 'UNKNOWN' }
    },
  }
  const { user } = openApp('/risk/RF1', client)
  await user.click(await screen.findByRole('radio', { name: /Clear/ }))
  await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Contract seen')
  await user.keyboard('{Enter}')
  expect(await offline()).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'No reply from the server' })).toHaveFocus()
})
