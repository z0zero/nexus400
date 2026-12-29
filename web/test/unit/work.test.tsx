import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'

/** Answers a command at once and every read after it only when released, as a slow line would. */
function slowAfterCommand(client: BankClient) {
  let release: () => void = () => undefined
  let gate: Promise<void> | undefined
  const slow: BankClient = {
    ...client,
    read: async (resource, params, signal) => {
      await gate
      return client.read(resource, params, signal)
    },
    command: async (operation, payload, options) => {
      const outcome = await client.command(operation, payload, options)
      gate = new Promise((resolve) => (release = resolve))
      return outcome
    },
  }
  return { slow, release: () => release() }
}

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
    expect(await screen.findByText('Sending. Do not enter it again.')).toBeInTheDocument()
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
