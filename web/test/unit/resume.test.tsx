import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'

const ACCOUNT = '001400000001'
const UNKNOWN = { name: 'No reply from the server' }

describe('a page that was reloaded before the answer came', () => {
  it('finds the request for a hold again and places it once', async () => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    const before = openApp(`/accounts/${ACCOUNT}`, client)
    await before.user.click(await screen.findByRole('button', { name: 'Place hold' }))
    await before.user.type(await screen.findByLabelText('Amount, IDR'), '1500000')
    await before.user.type(screen.getByLabelText('Reason'), 'Court order')
    client.demo!.setNetwork('LOSE_REPLY')
    await before.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Place hold' }))
    const key = within(await screen.findByRole('group', UNKNOWN)).getByText(/^web-/).textContent
    before.unmount()

    const after = openApp(`/accounts/${ACCOUNT}`, client)
    await after.user.click(await screen.findByRole('button', { name: 'Place hold' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText(key)).toBeInTheDocument()
    expect(dialog.getByText('You sent this request before the page was loaded again. A retry repeats it unchanged.')).toBeInTheDocument()
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: 'Place hold' })).not.toBeInTheDocument()
    await after.user.click(dialog.getByRole('button', { name: 'Check status' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect((await client.read('accounts/{accountNo}/holds', { accountNo: ACCOUNT })).items).toHaveLength(1)

    await after.user.click(await screen.findByRole('button', { name: 'Place hold' }))
    expect(await screen.findByLabelText('Amount, IDR')).toHaveValue('')
  })

  it('repeats exactly what was sent and names it afterwards', async () => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    const before = openApp('/customers/0010000001', client)
    await before.user.click(await screen.findByRole('button', { name: 'Change file' }))
    const mail = await screen.findByLabelText('Email')
    await before.user.clear(mail)
    await before.user.type(mail, 'new@example.id')
    client.demo!.setNetwork('LOSE_REQUEST')
    await before.user.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByRole('group', UNKNOWN)
    before.unmount()

    const after = openApp('/customers/0010000001', client)
    await after.user.click(await screen.findByRole('button', { name: 'Change file' }))
    await after.user.click(await screen.findByRole('button', { name: 'Check status' }))
    await after.user.click(await screen.findByRole('button', { name: 'Retry with same key' }))
    expect(await screen.findByText(/^The file is changed: Email/)).toBeInTheDocument()
    expect((await client.read('customers/{cifNo}', { cifNo: '0010000001' })).email).toBe('new@example.id')
  })

  it('leads from any page to a request whose dialog is gone, and shows it to nobody else', async () => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    const { user } = openApp(`/accounts/${ACCOUNT}`, client)
    await user.click(await screen.findByRole('button', { name: 'Place hold' }))
    await user.type(await screen.findByLabelText('Amount, IDR'), '1500000')
    await user.type(screen.getByLabelText('Reason'), 'Court order')
    client.demo!.setNetwork('LOSE_REPLY')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Place hold' }))
    await screen.findByRole('group', UNKNOWN)
    expect(screen.queryByRole('group', { name: '1 request has no answer yet' })).not.toBeInTheDocument()

    window.location.hash = '/customers'
    const notice = await screen.findByRole('group', { name: '1 request has no answer yet' })
    client.demo!.actAs('TELLER01')
    await waitFor(() => expect(notice).not.toBeInTheDocument())
    client.demo!.actAs('CSR01')
    await user.click(await screen.findByRole('button', { name: 'Show request: Place hold 001-400-000001' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Place hold 001-400-000001' }))
    await user.click(dialog.getByRole('button', { name: 'Check status' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('group', { name: '1 request has no answer yet' })).not.toBeInTheDocument()
    expect((await client.read('accounts/{accountNo}/holds', { accountNo: ACCOUNT })).items).toHaveLength(1)
  })
})
