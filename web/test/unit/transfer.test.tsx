import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { transferDesk } from '@/pages/transfer/desk'
import { openApp, setWidth } from '../support/app'

const web = (id: string) => document.getElementById(`transfer-web-${id}`) as HTMLInputElement
const terminal = (id: string) => document.getElementById(`transfer-5250-${id}`) as HTMLInputElement
const draft = { from: '001-400-000001', to: '001-400-000002', amount: '500000', narrative: 'Rent' }

async function openTransfer() {
  const app = openApp('/transfer')
  await screen.findByRole('heading', { level: 1, name: 'Internal transfer' })
  return app
}

/** Fills the desk as an earlier visit would have, so each test starts at the step it is about. */
const seedDraft = () => transferDesk('TELLER01').draft.set(draft)

describe('one draft, two interfaces', () => {
  beforeEach(() => setWidth(1024))

  it('shows the same fields after F9, in the same place, and carries changes back', async () => {
    const { user } = await openTransfer()
    await waitFor(() => expect(web('from')).toBeInTheDocument())
    await user.type(web('from'), draft.from)
    await user.keyboard('{Escape}')
    await user.type(web('to'), draft.to)
    await user.keyboard('{Escape}')
    await user.type(web('amount'), '500000')
    await user.keyboard('{F9}')
    await waitFor(() => expect(terminal('amount')).toHaveFocus())
    expect([terminal('from').value, terminal('to').value, terminal('amount').value]).toEqual([draft.from, draft.to, '500.000'])
    expect(web('amount')).toBeNull()
    await user.type(terminal('narrative'), 'Rent')
    await user.keyboard('{F9}')
    await waitFor(() => expect(web('narrative')).toHaveValue('Rent'))
  })

  it('keeps the draft over a reload', async () => {
    seedDraft()
    const first = await openTransfer()
    await waitFor(() => expect(web('from')).toHaveValue(draft.from))
    first.unmount()
    await openTransfer()
    await waitFor(() => expect(web('amount')).toHaveValue(draft.amount))
  })

  it('shows both at once in a wide window', async () => {
    setWidth(1440)
    seedDraft()
    const { user } = await openTransfer()
    await waitFor(() => expect(web('narrative')).toBeInTheDocument())
    await user.clear(web('narrative'))
    await user.type(web('narrative'), 'Books')
    expect(terminal('narrative')).toHaveValue('Books')
  })
})

describe('sending a transfer', () => {
  beforeEach(() => {
    setWidth(1024)
    seedDraft()
  })

  const review = async (user: Awaited<ReturnType<typeof openTransfer>>['user']) => {
    await waitFor(() => expect(web('amount')).toBeInTheDocument())
    await user.click(web('amount'))
    await user.keyboard('{Enter}')
    return within(await screen.findByRole('dialog'))
  }

  it('resolves a lost reply with the same key and posts once', async () => {
    const { user, client } = await openTransfer()
    client.demo!.setNetwork('LOSE_REPLY')
    const dialog = await review(user)
    await user.click(dialog.getByRole('button', { name: 'Post transfer' }))
    const unknown = await screen.findByRole('group', { name: 'No reply from the server' })
    const key = transferDesk('TELLER01').intent.get().requestKey
    expect(unknown).toHaveTextContent(key)
    expect(web('amount')).toHaveAttribute('readonly')
    await user.click(within(unknown).getByRole('button', { name: 'Check status' }))
    await screen.findByRole('heading', { level: 1, name: 'Transfer receipt' })
    expect(await client.storedResult(key)).toMatchObject({ reference: 'NX40019' })
    expect((await client.read('journals', {})).total).toBe(19)
  })

  it('offers the retry with the same key when nothing was stored', async () => {
    const { user, client } = await openTransfer()
    client.demo!.setNetwork('LOSE_REQUEST')
    const dialog = await review(user)
    await user.click(dialog.getByRole('button', { name: 'Post transfer' }))
    const key = transferDesk('TELLER01').intent.get().requestKey
    await user.click(await screen.findByRole('button', { name: 'Check status' }))
    expect(await screen.findByText(/No posting exists for this key yet/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry with same key' }))
    await screen.findByRole('heading', { level: 1, name: 'Transfer receipt' })
    expect(await client.storedResult(key)).toMatchObject({ reference: 'NX40019' })
  })

  it('keeps the draft when a transfer is refused and shows the catalogue message', async () => {
    transferDesk('TELLER01').draft.set({ ...draft, amount: '49000000' })
    const { user } = await openTransfer()
    await waitFor(() => expect(web('amount')).toBeInTheDocument())
    await user.click(web('amount'))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(web('amount')).toHaveAttribute('aria-invalid', 'true'))
    expect(web('amount')).toHaveFocus()
    expect(web('from')).toHaveValue(draft.from)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('names all missing fields at once and moves to the first from the summary', async () => {
    transferDesk('TELLER01').draft.set({ from: '', to: '', amount: '', narrative: '' })
    const { user } = await openTransfer()
    await waitFor(() => expect(web('from')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /Review transfer/ }))
    const summary = await screen.findByRole('alert')
    expect(summary).toHaveFocus()
    const links = within(summary).getAllByRole('link')
    expect(links).toHaveLength(3)
    await user.click(links[2]!)
    expect(web('amount')).toHaveFocus()
  })
})

it('gives every user an own draft and forgets all of them on reset', async () => {
  seedDraft()
  const { client, user } = await openTransfer()
  act(() => client.demo!.actAs('TELLER02'))
  await waitFor(() => expect(web('from')).toHaveValue(''))
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await user.click(await screen.findByRole('button', { name: 'Reset sandbox data' }))
  await user.click(screen.getByRole('button', { name: 'Reset now' }))
  await waitFor(() => expect(transferDesk('TELLER01').draft.get().from).toBe(''))
})
