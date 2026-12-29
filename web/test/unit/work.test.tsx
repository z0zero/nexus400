import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'
import { slowAfterCommand } from '../support/slow'

describe('a finished request', () => {
  it('is neither called unposted nor opened again by a second Enter while the page after it still loads', async () => {
    const { slow, release } = slowAfterCommand(createSimClient())
    const { user } = openApp('/fx/deal', slow)
    const from = await screen.findByLabelText('Debit account')
    await user.type(from, '001420000001')
    await user.tab()
    await waitFor(() => expect(screen.getByRole('option', { name: /001-400-000001/ })).toBeInTheDocument())
    await user.selectOptions(screen.getByLabelText('Credit account'), '001400000001')
    await user.type(screen.getByLabelText(/^Amount/), '100{Enter}')
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Post deal' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('The bank has answered. The figures are being read again.')).toBeInTheDocument()
    expect(screen.queryByText(/^Not posted/)).toBeNull()

    fireEvent.submit(document.getElementById('fx-deal') as HTMLFormElement)
    await Promise.resolve()
    release()
    expect(await screen.findByRole('heading', { level: 1, name: 'Transaction NX40019' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()

    window.location.hash = '/fx/deal'
    await waitFor(() => expect(screen.getByLabelText('Debit account')).toHaveValue(''))
  })
})
