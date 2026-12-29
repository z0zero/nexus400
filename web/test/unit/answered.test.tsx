import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ClientFailure, type BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'
import { must } from '../support/history'
import { slowAfterCommand } from '../support/slow'

const ANSWERED = 'The bank has answered. The figures are being read again.'
type User = ReturnType<typeof openApp>['user']
const dialog = async () => within(await screen.findByRole('dialog'))
const moment = () => act(() => new Promise((done) => setTimeout(done, 20)))

/** What was sent since then, by operation. */
function counted(client: BankClient): { client: BankClient; sent: string[] } {
  const sent: string[] = []
  return { client: { ...client, command: (operation, payload, options) => (sent.push(operation), client.command(operation, payload, options)) }, sent }
}

async function placeHold(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Place hold' }))
  const form = await dialog()
  await user.type(form.getByRole('textbox', { name: /^Amount/ }), '1500000')
  await user.type(form.getByRole('textbox', { name: 'Reason' }), 'Card payment abroad')
  await user.click(form.getByRole('button', { name: 'Place hold' }))
}

/** The bank has answered, but on a slow line the page shows the old figures for a while. Nobody may take the work for undone then. */
describe('between the answer and the new figures', () => {
  it('a dialog cannot be left', async () => {
    const bank = createSimClient()
    bank.demo!.actAs('CSR01')
    const { client, sent } = counted(bank)
    const { slow, release } = slowAfterCommand(client)
    const { user } = openApp('/accounts/001400000001', slow)
    await placeHold(user)
    const open = await dialog()
    await waitFor(() => expect(open.getByRole('status')).toHaveTextContent(ANSWERED))
    expect(open.queryByRole('button', { name: 'Cancel' })).toBeNull()
    await user.keyboard('{Escape}')
    await user.keyboard('{F12}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent).toEqual(['HOLD_PLACE'])
  })

  it('an approver is not told that nothing is posted, and can decide only once', async () => {
    const bank = createSimClient()
    const { reference } = await must(bank, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' })
    const { approvalId } = await must(bank, 'REVERSAL', { reference: reference!, reason: 'Entered twice' })
    bank.demo!.actAs('HEADTLR01')
    const { slow, release } = slowAfterCommand(bank)
    const { user } = openApp(`/approvals/${approvalId}`, slow)
    await user.click(await screen.findByRole('button', { name: 'Approve and post' }))
    expect((await screen.findAllByText(ANSWERED)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Nothing is posted yet/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Reject' }))
    expect(screen.queryByRole('textbox', { name: /Reason/ })).toBeNull()
    release()
    expect(await screen.findByText(/^Approved and posted\./)).toBeInTheDocument()
  })

  it('a decision on a risk flag is not asked for again', async () => {
    const bank = createSimClient()
    const outcome = await bank.demo!.senderAs('SVCCHNL').command('TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, { requestKey: 'answered-1', channel: 'MOBILE' })
    expect(outcome).toMatchObject({ kind: 'RESULT', result: { status: 'POSTED' } })
    bank.demo!.actAs('BACKOFC01')
    const { slow, release } = slowAfterCommand(bank)
    const { user } = openApp('/risk/RF1', slow)
    await user.click(await screen.findByRole('radio', { name: /Escalate/ }))
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'No contract behind it')
    await user.click(screen.getByRole('button', { name: /Record decision/ }))
    expect(await screen.findByText(ANSWERED)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Reason' })).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: /Record decision/ })).toHaveAttribute('aria-busy', 'true')
    release()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Record decision/ })).toBeNull())
  })
})

it('a dialog that was opened again while its request was on the way closes when the answer comes', async () => {
  const bank = createSimClient()
  bank.demo!.actAs('CSR01')
  let answer: () => void = () => undefined
  const line = new Promise<void>((done) => (answer = done))
  const client: BankClient = { ...bank, command: async (operation, payload, options) => { await line; return bank.command(operation, payload, options) } }
  const { user } = openApp('/accounts/001400000001', client)
  await placeHold(user)
  // The back button of a phone leaves a page whatever it shows.
  act(() => { window.location.hash = '/accounts' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  act(() => { window.location.hash = '/accounts/001400000001' })
  await user.click(await screen.findByRole('button', { name: 'Place hold' }))
  expect((await dialog()).queryByRole('textbox', { name: /^Amount/ })).toBeNull()
  answer()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await moment()
  expect((await bank.read('accounts/{accountNo}/holds', { accountNo: '001400000001' })).items).toHaveLength(1)
})

/** The check of a lost answer is on the way while its page or dialog is left and the same command is opened again. */
const leave = async () => {
  act(() => { window.location.hash = '/accounts' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
it.each([
  ['in the dialog', async (user: User) => {
    await user.click((await dialog()).getByRole('button', { name: 'Check status' }))
    await leave()
  }],
  ['in the notice of the bank', async (user: User) => {
    await leave()
    await user.click(await screen.findByRole('button', { name: /^Show request: / }))
    await user.click((await dialog()).getByRole('button', { name: 'Check status' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }],
])('a dialog that was opened again while its answer was looked for %s closes when it comes', async (_, checkAndLeave) => {
  const bank = createSimClient()
  bank.demo!.actAs('CSR01')
  let found: () => void = () => undefined
  const search = new Promise<void>((done) => (found = done))
  const { client, sent } = counted({ ...bank, storedResult: async (key) => { await search; return bank.storedResult(key) } })
  const { user } = openApp('/accounts/001400000001', client)
  bank.demo!.setNetwork('LOSE_REPLY')
  await placeHold(user)
  await screen.findByRole('group', { name: 'No reply from the server' })
  bank.demo!.setNetwork('NORMAL')
  await checkAndLeave(user)
  act(() => { window.location.hash = '/accounts/001400000001' })
  await user.click(await screen.findByRole('button', { name: 'Place hold' }))
  expect((await dialog()).getByRole('group', { name: 'No reply from the server' })).toBeInTheDocument()
  found()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await moment()
  expect(sent).toEqual(['HOLD_PLACE'])
  expect((await bank.read('accounts/{accountNo}/holds', { accountNo: '001400000001' })).items).toHaveLength(1)
})

/** The command arrived, but the line is down for the reads after it. */
describe('when the new figures cannot be read', () => {
  const UNREAD = 'The bank has answered, but the new figures could not be read. Refresh to see them.'
  function downAfterCommand(bank: BankClient) {
    let down = false
    const client: BankClient = {
      ...bank,
      read: (resource, params, signal) => (down ? Promise.reject(new ClientFailure('NO_REPLY')) : bank.read(resource, params, signal)),
      command: async (operation, payload, options) => { const outcome = await bank.command(operation, payload, options); down = true; return outcome },
    }
    return { client, up: () => (down = false) }
  }

  it('the page of a request says so and does not claim to read', async () => {
    const bank = createSimClient()
    const { reference } = await must(bank, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' })
    const { approvalId } = await must(bank, 'REVERSAL', { reference: reference!, reason: 'Entered twice' })
    bank.demo!.actAs('HEADTLR01')
    const { client, up } = downAfterCommand(bank)
    const { user } = openApp(`/approvals/${approvalId}`, client)
    await user.click(await screen.findByRole('button', { name: 'Approve and post' }))
    expect((await screen.findAllByText(UNREAD)).length).toBeGreaterThan(0)
    expect(screen.queryByText(ANSWERED)).toBeNull()
    up()
    await user.keyboard('{F5}')
    expect(await screen.findByText(/^Approved and posted\./)).toBeInTheDocument()
  })

  it('the page of a risk flag says so too', async () => {
    const bank = createSimClient()
    await bank.demo!.senderAs('SVCCHNL').command('TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, { requestKey: 'answered-2', channel: 'MOBILE' })
    bank.demo!.actAs('BACKOFC01')
    const { client, up } = downAfterCommand(bank)
    const { user } = openApp('/risk/RF1', client)
    await user.click(await screen.findByRole('radio', { name: /Escalate/ }))
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'No contract behind it')
    await user.click(screen.getByRole('button', { name: /Record decision/ }))
    expect(await screen.findByText(UNREAD)).toBeInTheDocument()
    up()
    await user.keyboard('{F5}')
    await waitFor(() => expect(screen.queryByText(UNREAD)).toBeNull())
  })
})
