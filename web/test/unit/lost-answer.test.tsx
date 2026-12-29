import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { paymentDesk } from '@/pages/payments/desks'
import { EMPTY_PAYMENT } from '@/pages/payments/rules'
import { cashDesk, closingDesk, openingDesk } from '@/pages/till/desk'
import { EMPTY_CASH } from '@/pages/till/rules'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'

type User = ReturnType<typeof openApp>['user']

const DINA = '001400000001'
const RAKA = '001400000002'
const LOAN = '001700000001'
const dialog = async () => within(await screen.findByRole('dialog'))
const press = async (user: User, name: string | RegExp) => user.click(await screen.findByRole('button', { name }))

interface Case {
  who: string
  path: string
  before?: (client: BankClient) => Promise<unknown>
  send: (user: User) => Promise<unknown>
  /** What the form or its page has to say while nobody knows the outcome, with the command in the books already. */
  still: () => unknown
  /** What only a page that applies the command a second time would say. */
  never?: string | RegExp
}

const CASES: Readonly<Record<string, Case>> = {
  'the opening of a till': {
    who: 'TELLER02',
    path: '/till',
    send: async (user) => {
      act(() => openingDesk('TELLER02').draft.set({ pieces: { 100000: '10' } }))
      await press(user, /Review opening/)
      await user.click((await dialog()).getByRole('button', { name: 'Open till' }))
    },
    still: () => expect(screen.getByRole('textbox', { name: /100\.000/ })).toHaveValue('10'),
  },
  'the closing of a till with a difference': {
    who: 'TELLER01',
    path: '/till/close',
    send: async (user) => {
      act(() => closingDesk('TELLER01.TL1').draft.set({ pieces: { 100000: '999' } }))
      await press(user, /Review closing/)
      await user.click((await dialog()).getByRole('button', { name: 'Close till' }))
    },
    still: () => expect(screen.getByText(/covers it, so no approval is needed/)).toBeInTheDocument(),
    never: /from earlier today/,
  },
  'a cash deposit': {
    who: 'TELLER01',
    path: '/till/deposit',
    send: async (user) => {
      await screen.findByRole('heading', { level: 1, name: /deposit/i })
      act(() => cashDesk('deposit', 'TELLER01').draft.set({ ...EMPTY_CASH, account: '001-400-000001', amount: '200000', pieces: { 100000: '2' } }))
      await user.click(document.getElementById('cash-web-amount')!)
      await user.keyboard('{Enter}')
      await user.click((await dialog()).getByRole('button', { name: 'Post deposit' }))
    },
    still: () => expect(screen.getAllByText(/12\.700\.000/).length).toBeGreaterThan(0),
    never: 'Rp100.400.000',
  },
  'a payment': {
    who: 'TELLER01',
    path: '/payments/bill',
    send: async (user) => {
      act(() => paymentDesk('BILL_PAYMENT', 'TELLER01').draft.set({ ...EMPTY_PAYMENT, from: '001-400-000001', biller: 'PWR01', reference: 'SYN-2026-01', amount: '350000' }))
      await press(user, /Review payment/)
      await user.click((await dialog()).getByRole('button', { name: 'Post payment' }))
    },
    still: () => expect(screen.getAllByText(/available Rp12\.1/).length).toBeGreaterThan(0),
    never: 'Available after posting',
  },
  'a hold': {
    who: 'CSR01',
    path: `/accounts/${DINA}`,
    send: async (user) => {
      await press(user, 'Place hold')
      const form = await dialog()
      await user.type(form.getByLabelText('Amount, IDR'), '1500000')
      await user.type(form.getByLabelText('Reason'), 'Court order')
      await user.click(form.getByRole('button', { name: 'Place hold' }))
    },
    still: () => expect(screen.getAllByText('11.000.000').length).toBeGreaterThan(0),
    never: '9.500.000',
  },
  'a change of the customer file': {
    who: 'CSR01',
    path: '/customers/0010000001',
    send: async (user) => {
      await press(user, 'Change file')
      const mail = (await dialog()).getByLabelText('Email')
      await user.clear(mail)
      await user.type(mail, 'new@example.invalid')
      await press(user, 'Save changes')
    },
    still: () => expect(within(screen.getByRole('dialog')).getByText('new@example.invalid')).toBeInTheDocument(),
    never: 'Your changes appear here before you save them.',
  },
  'a customer file that becomes inactive': {
    who: 'CSR01',
    path: '/customers/0010000008',
    before: async (client) => {
      client.demo!.actAs('CSR01')
      const { result } = await must(client, 'CIF_CREATE', { name: 'Rani Kartika', type: 'INDIVIDUAL', branch: '001', riskRating: 'LOW' })
      expect(result?.cifNo).toBe('0010000008')
    },
    send: async (user) => {
      await press(user, 'Make file inactive')
      await user.click((await dialog()).getByRole('button', { name: 'Make file inactive' }))
    },
    still: () => expect(screen.getByRole('dialog', { name: 'Make file inactive' })).toBeInTheDocument(),
  },
  'the repayment of the first of two instalments': {
    who: 'TELLER01',
    path: `/loans/${LOAN}`,
    // The settlement account is empty on both due dates, so two instalments wait.
    before: async (client) => {
      const { availableBalance } = await client.read('accounts/{accountNo}', { accountNo: RAKA })
      await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: RAKA, toAccountNo: DINA, amount: availableBalance })
      await closeDays(client, 21)
    },
    send: async (user) => {
      await press(user, 'Repay instalment 1')
      const form = await dialog()
      const source = form.getByRole('combobox', { name: 'Pay from' })
      await user.clear(source)
      await user.type(source, DINA)
      await user.keyboard('{Escape}')
      await user.click(form.getByRole('button', { name: 'Post repayment' }))
    },
    still: () => expect(screen.getByRole('dialog', { name: 'Repay instalment 1' })).toBeInTheDocument(),
  },
  'the end of day': {
    who: 'OPER01',
    path: '/batch',
    before: (client) => must(client, 'TILL_CLOSE', { countedAmount: '100000000.00' }),
    send: async (user) => {
      await press(user, /^Run end of day/)
      await user.click((await dialog()).getByRole('button', { name: /^Run end of day/ }))
    },
    still: () => expect(screen.getByRole('dialog', { name: /^Run end of day/ })).toBeInTheDocument(),
  },
  'a risk decision': {
    who: 'BACKOFC01',
    path: '/risk/RF1',
    before: (client) => must(client.demo!.senderAs(), 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, 'MOBILE'),
    send: async (user) => {
      await user.click(await screen.findByRole('radio', { name: /Clear/ }))
      await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Contract seen{Enter}')
    },
    still: () => expect(screen.getByRole('textbox', { name: 'Reason' })).toHaveValue('Contract seen'),
    never: 'Cleared. The flag is closed.',
  },
  'an approval': {
    who: 'HEADTLR01',
    path: '/approvals/AP1',
    before: async (client) => {
      const { reference } = await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '500000.00' })
      await must(client, 'REVERSAL', { reference: reference!, reason: 'Wrong beneficiary' })
    },
    send: (user) => press(user, 'Approve and post'),
    still: () => expect(screen.getByText('Approved')).toBeInTheDocument(),
    never: /^Approved and posted\. Reference/,
  },
  'an exception that is resolved': {
    who: 'BACKOFC01',
    path: '/reconciliation?exception=EX1',
    before: (client) => must(client, 'TILL_CLOSE', { countedAmount: '99950000.00' }),
    send: async (user) => {
      const form = await dialog()
      await user.type(await form.findByRole('textbox'), 'Counted again')
      await user.click(form.getByRole('button', { name: 'Resolve exception' }))
    },
    still: () => expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Counted again'),
  },
}

/** The bank has the command and the pages have read the books again, but the person knows neither. The form must stay with its request. */
it.each(Object.entries(CASES))('%s keeps its open outcome while the books show it already', async (_, { who, path, before, send, still, never }) => {
  const client = createSimClient()
  await before?.(client)
  client.demo!.actAs(who)
  const { user } = openApp(path, client)
  await screen.findByRole('heading', { level: 1 })
  client.demo!.setNetwork('LOSE_REPLY')
  await send(user)
  const unknown = { name: 'No reply from the server' }
  await screen.findByRole('group', unknown)
  // The simulation answers within the same turn, so after the next one every page has read again.
  await act(() => new Promise((done) => setTimeout(done)))
  expect(screen.getByRole('group', unknown)).toHaveFocus()
  still()
  if (never) expect(screen.queryByText(never)).toBeNull()
  await press(user, 'Check status')
  await waitFor(() => expect(screen.queryByRole('group', unknown)).toBeNull())
})

/** What the pages send from now on. */
function commandsOf(client: BankClient): readonly string[] {
  const command = client.command.bind(client)
  const sent: string[] = []
  client.command = ((...request: Parameters<typeof command>) => {
    sent.push(request[0])
    return command(...request)
  }) as typeof client.command
  return sent
}

/** On a slow line the pages are read again for a while after the answer was found. Nothing on the screen may turn to the next thing until then. */
it.each([
  ['the repayment of the first of two instalments', 'Repay instalment 1', 'Post repayment', 'LOAN_REPAY'],
  ['a customer file that becomes inactive', 'Make file inactive', 'Make file inactive', 'CIF_UPDATE'],
] as const)('%s is not sent again while its page is read once more', async (name, title, submit, operation) => {
  const { who, path, before, send } = CASES[name]!
  const client = createSimClient()
  await before?.(client)
  client.demo!.actAs(who)
  const read = client.read.bind(client)
  let answer: () => void = () => undefined
  let line = Promise.resolve()
  client.read = ((resource: 'journals', params: object) => line.then(() => read(resource, params))) as unknown as typeof client.read
  const sent = commandsOf(client)

  const { user } = openApp(path, client)
  await screen.findByRole('heading', { level: 1 })
  client.demo!.setNetwork('LOSE_REPLY')
  await send(user)
  const unknown = { name: 'No reply from the server' }
  await screen.findByRole('group', unknown)
  await act(() => new Promise((done) => setTimeout(done)))
  client.demo!.setNetwork('NORMAL')

  line = new Promise((done) => (answer = done))
  await press(user, 'Check status')
  await waitFor(() => expect(screen.queryByRole('group', unknown)).toBeNull())
  const open = within(screen.getByRole('dialog', { name: title }))
  await user.click(open.getByRole('button', { name: submit }))
  await user.keyboard('{Enter}')
  expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument()
  answer()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent.filter((one) => one === operation)).toHaveLength(1)
})

it('a repayment is not sent when its dialog is closed while the account is still read again', async () => {
  const { who, path, before } = CASES['the repayment of the first of two instalments']!
  const client = createSimClient()
  await before?.(client)
  client.demo!.actAs(who)
  const read = client.read.bind(client)
  let answer: () => void = () => undefined
  let line = Promise.resolve()
  client.read = ((resource: 'journals', params: object) => line.then(() => read(resource, params))) as unknown as typeof client.read
  const sent = commandsOf(client)

  const { user } = openApp(path, client)
  await press(user, 'Repay instalment 1')
  const open = await dialog()
  const source = open.getByRole('combobox', { name: 'Pay from' })
  await user.clear(source)
  await user.type(source, DINA)
  await user.keyboard('{Escape}')
  line = new Promise((done) => (answer = done))
  await user.click(open.getByRole('button', { name: 'Post repayment' }))
  await user.click(open.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  answer()
  await act(() => new Promise((done) => setTimeout(done, 50)))
  expect(sent).toEqual([])
})
