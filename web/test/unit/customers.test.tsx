import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { changesOf, emailFits, phoneFits, profileProblems, sameName } from '@/pages/customers/rules'
import { openApp } from '../support/app'
import { must } from '../support/history'

const DINA = '0010000001'
const customerOf = (client: BankClient, cifNo: string) => client.read('customers/{cifNo}', { cifNo })

describe('rules of a customer file', () => {
  it('sees one name behind two spellings', () => {
    expect(sameName('Dina Laras', '  dina   LARAS ')).toBe(true)
    expect(sameName('Dina Laras', 'Dina Larasati')).toBe(false)
  })
  it('checks addresses and numbers', () => {
    expect(['a@example.invalid', 'rani.k@mail.example.invalid'].map(emailFits)).toEqual([true, true])
    expect(['', 'rani', 'rani@invalid', 'rani@.invalid', 'ra ni@example.invalid', 'a@b@example.invalid'].map(emailFits)).toEqual([false, false, false, false, false, false])
    expect(['SYN-0010000008', 'syn-1234', '+62 22 5550 0100', '02255500100'].map(phoneFits)).toEqual([true, true, true, true])
    expect(['', 'SYN-', '1234567', '1234567890123456', '+62 22 call', '-62225550100'].map(phoneFits)).toEqual([false, false, false, false, false, false])
  })
  it('allows an empty address in a new file only', () => {
    const blank = { name: 'Rani Kartika', riskRating: 'LOW' as const, email: ' ', phone: '' }
    const fields = (...args: Parameters<typeof profileProblems>) => profileProblems(...args).map(({ field }) => field)
    expect(fields(blank, { namesake: false, blankAllowed: true })).toEqual([])
    expect(fields(blank, { namesake: true, blankAllowed: false })).toEqual(['another', 'email', 'phone'])
    expect(fields({ ...blank, name: '  ' }, { namesake: true, blankAllowed: true })).toEqual(['name'])
  })
  it('sends only what differs', () => {
    const file = { name: 'Rani Kartika', riskRating: 'LOW' as const, email: 'rani@example.invalid', phone: 'SYN-1234' }
    expect(changesOf(file, { ...file, name: ' Rani  Kartika ' })).toEqual({})
    expect(changesOf(file, { ...file, name: ' Rani   Kartika Dewi' })).toEqual({ name: 'Rani Kartika Dewi' })
    expect(changesOf(file, { ...file, riskRating: 'HIGH', phone: 'SYN-5678 ' })).toEqual({ riskRating: 'HIGH', phone: 'SYN-5678' })
    expect(changesOf({ ...file, email: null, phone: null }, { ...file, email: ' ', phone: '' })).toEqual({})
  })
})

describe('customer pages', () => {
  let client: BankClient
  beforeEach(() => {
    client = createSimClient()
    client.demo!.actAs('CSR01')
  })
  type User = ReturnType<typeof openApp>['user']
  const review = (user: User) => user.click(screen.getByRole('button', { name: /Review customer file/ }))
  const register = async (user: User) => {
    await review(user)
    await user.click(within(await screen.findByRole('dialog', { name: 'Register this customer' })).getByRole('button', { name: 'Register customer' }))
  }

  it('registers a customer and leads to the first account', async () => {
    const { user } = openApp('/customers/new', client)
    await user.type(await screen.findByLabelText('Full name'), 'Rani Kartika')
    expect(await screen.findByText('No other file contains this name.')).toBeInTheDocument()
    await review(user)
    expect(within(await screen.findByRole('dialog', { name: 'Register this customer' })).getAllByText('Empty')).toHaveLength(2)
    await user.keyboard('{Escape}')
    await register(user)
    // Seven files exist in branch 001, so the next number ends in 8.
    expect(await screen.findByText('Rani Kartika is registered with CIF number 0010000008. The next step is an account.')).toBeInTheDocument()
    expect(await customerOf(client, '0010000008')).toMatchObject({ name: 'Rani Kartika', type: 'INDIVIDUAL', riskRating: 'LOW', branch: '001', status: 'ACTIVE', openedOn: '2026-01-30', email: null, phone: null })
    expect(screen.getAllByText('Empty')).toHaveLength(2)
    await user.click(screen.getAllByRole('button', { name: /^Open account/ })[0]!)
    await waitFor(() => expect(window.location.hash).toBe('#/accounts/open?cif=0010000008'))
  })

  it('asks before a second file with the same name', async () => {
    const { user } = openApp('/customers/new', client)
    await user.type(await screen.findByLabelText('Full name'), 'dina  laras')
    await screen.findByRole('checkbox', { name: 'This is a different customer with the same name' })
    await review(user)
    const question = screen.getByRole('checkbox')
    await waitFor(() => expect(question).toHaveFocus())
    expect(question).toHaveAccessibleDescription('A file with this name exists. Open it, or confirm that this is a different customer.')
    expect(screen.getByRole('link', { name: `Open ${DINA}` })).toHaveAttribute('href', `#/customers/${DINA}`)
    expect((await client.read('customers', {})).total).toBe(12)
    await user.click(question)
    await register(user)
    await waitFor(() => expect(window.location.hash).toBe('#/customers/0010000008?registered=1'))
    // Stored with one blank, so the next search finds both files.
    expect((await client.read('customers', { query: 'dina laras' })).total).toBe(2)
  })

  it('lists format problems together and sends nothing', async () => {
    const { user } = openApp('/customers/new', client)
    await user.type(await screen.findByLabelText(/^Email/), 'rani@invalid')
    await user.type(screen.getByLabelText(/^Phone/), '12')
    await review(user)
    const summary = await screen.findByRole('alert')
    expect(within(summary).getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['Enter the name of the customer.', 'An email address looks like name@example.invalid.', 'Use SYN- and digits, or a number of 8 to 15 digits.'])
    expect((await client.read('customers', {})).total).toBe(12)
  })

  it('finds the file again after a lost reply', async () => {
    client.demo!.setNetwork('LOSE_REPLY')
    const { user } = openApp('/customers/new', client)
    await user.type(await screen.findByLabelText('Full name'), 'Rani Kartika')
    await register(user)
    expect((await screen.findAllByText('No reply from the server')).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Full name')).toHaveAttribute('readonly')
    await user.click(screen.getByRole('button', { name: 'Check status' }))
    await waitFor(() => expect(window.location.hash).toBe('#/customers/0010000008?registered=1'))
    expect((await client.read('customers', {})).total).toBe(13)
  })

  it('shows old and new value and changes nothing else', async () => {
    const before = await customerOf(client, DINA)
    const { user } = openApp(`/customers/${DINA}`, client)
    await user.click(await screen.findByRole('button', { name: 'Change file' }))
    const dialog = within(await screen.findByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Save changes' }))
    expect(dialog.getByText('Nothing is different from the file. Change a field first.')).toBeInTheDocument()
    await user.clear(dialog.getByLabelText('Phone'))
    await user.click(dialog.getByRole('button', { name: 'Save changes' }))
    expect(dialog.getByText('The phone number cannot be removed, only replaced.')).toBeInTheDocument()
    await user.type(dialog.getByLabelText('Phone'), 'SYN-0999')
    await user.selectOptions(dialog.getByLabelText('Risk rating'), 'HIGH')
    expect(dialog.getByText(before.phone ?? 'Empty')).toBeInTheDocument()
    expect(dialog.getByText('A debit of Rp100.000.000 or more raises a risk flag for review.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('The file is changed: Risk rating, Phone.')).toBeInTheDocument()
    expect(await customerOf(client, DINA)).toEqual({ ...before, phone: 'SYN-0999', riskRating: 'HIGH' })
  })

  it('names the open accounts that keep a file active', async () => {
    const { user } = openApp(`/customers/${DINA}`, client)
    await user.click(await screen.findByRole('button', { name: 'Make file inactive' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['001-400-000001', '001-420-000001', '001-500-000001'])
    expect(dialog.queryByRole('button', { name: 'Make file inactive' })).not.toBeInTheDocument()
  })

  it('makes a file without accounts inactive and active again', async () => {
    const { result } = await must(client, 'CIF_CREATE', { name: 'Rani Kartika', type: 'INDIVIDUAL', branch: '001', riskRating: 'LOW' })
    const cifNo = result!.cifNo!
    const { user } = openApp(`/customers/${cifNo}`, client)
    for (const [title, status] of [['Make file inactive', 'INACTIVE'], ['Make file active', 'ACTIVE']] as const) {
      await user.click(await screen.findByRole('button', { name: title }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: title }))
      await waitFor(async () => expect((await customerOf(client, cifNo)).status).toBe(status))
      if (status === 'INACTIVE') {
        expect(await screen.findByText('The file is inactive.')).toBeInTheDocument()
        expect(screen.getByText('This file cannot open an account, deposit or loan until it is active again.')).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /^Open account/ })).not.toBeInTheDocument()
      }
    }
  })

  it('shows the whole relationship with the balances of the bank', async () => {
    client.demo!.actAs('HEADTLR01')
    openApp('/customers/0010000002', client)
    const loans = within(await screen.findByRole('table', { name: 'Loans' }))
    const file = await customerOf(client, '0010000002')
    const [loan] = (await client.read('loans', {})).items
    expect(loan?.outstanding).toBe(file.loansOutstandingIdr)
    expect(loans.getByRole('link', { name: '001-700-000001' })).toBeInTheDocument()
    expect(screen.getByText('This customer has no term deposit.')).toBeInTheDocument()
  })

  it('lists requests that wait for a decision about an account of the customer', async () => {
    await must(client, 'ACCOUNT_RESTRICT', { accountNo: '001400000001', restriction: 'DEBIT', reason: 'Card lost' })
    openApp(`/customers/${DINA}`, client)
    expect(await within(await screen.findByRole('region', { name: 'Open requests' })).findByRole('link', { name: 'AP1' })).toBeInTheDocument()
  })

  it('tells a teller and a colleague of another branch who can change the file', async () => {
    client.demo!.actAs('TELLER01')
    const first = openApp(`/customers/${DINA}`, client)
    expect(await screen.findByText('Teller cannot do this. It can be done by: customer service.')).toBeInTheDocument()
    first.unmount()
    client.demo!.actAs('CSR21')
    openApp(`/customers/${DINA}`, client)
    expect(await screen.findByText(/Bandung/, { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change file' })).not.toBeInTheDocument()
  })
})
