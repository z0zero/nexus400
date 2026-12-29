import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { bucketOf, breakLines, checkPlacement, ladderOf, maturityLines, outcomeOf, placementLines, postsOn, termOf, yieldOf, type Deposit, type Instruction } from '@/pages/deposits/rules'
import { errorText } from '@/i18n/errors'
import { openApp } from '../support/app'
import { closeDays, endDay, must } from '../support/history'
import { posted, previewed } from '../support/lines'
import { whole } from '../support/whole'

const TAX = { ratePercent: '20.000000', exemptUpTo: '7500000.00' }
const DINA = '001400000001'
const DEPOSIT = '001500000001'

const accountOf = (client: BankClient, accountNo: string) => client.read('accounts/{accountNo}', { accountNo })
const depositOf = (client: BankClient, accountNo: string) => client.read('term-deposits/{accountNo}', { accountNo })

describe('term and yield', () => {
  it('clamps the maturity to the end of a shorter month', () => {
    // 30 January plus one month has no 30 February. 29 days earn interest.
    expect(termOf('2026-01-30', 1)).toEqual({ startDate: '2026-01-30', maturityDate: '2026-02-28', days: 29 })
    expect(termOf('2026-01-30', 12)).toEqual({ startDate: '2026-01-30', maturityDate: '2027-01-30', days: 365 })
  })
  it('posts a maturity on the next business day', () => {
    expect(postsOn('2026-02-28')).toBe('2026-03-02') // Saturday, Monday
    expect(postsOn('2026-04-30')).toBe('2026-04-30')
  })
  it('computes interest and tax by hand', () => {
    // 10,000,000 x 3.25% x 31 / 365 = 27,602.739726; 20% of 27,603 = 5,520.6
    expect(yieldOf('10000000.00', '3.250000', 31, TAX)).toEqual({ gross: '27603.00', tax: '5521.00', net: '22082.00' })
    // 75,000,000 x 3.5% x 90 / 365 = 647,260.273973; 20% = 129,452
    expect(yieldOf('75000000.00', '3.500000', 90, TAX)).toEqual({ gross: '647260.00', tax: '129452.00', net: '517808.00' })
  })
  it('agrees with the projection of the bank for every deposit', async () => {
    const client = createSimClient()
    for (const [productCode, amount] of [['TD-01M', '8000000.00'], ['TD-06M', '12345678.00'], ['TD-12M', '50000000.00']] as const) await must(client, 'TD_OPEN', { fromAccountNo: '003410000001', productCode, amount, instruction: 'PAYOUT' })
    const { items } = await client.read('term-deposits', { size: 200 })
    expect(items).toHaveLength(4)
    for (const { accountNo, principal, rate, startDate, termMonths, maturityDate } of items) {
      const term = termOf(startDate, termMonths)
      const { gross, tax, net } = yieldOf(principal, rate, term.days, TAX)
      expect(term.maturityDate).toBe(maturityDate)
      expect((await depositOf(client, accountNo)).projection).toEqual({ grossInterest: gross, tax, netInterest: net })
    }
  })
})

describe('maturity ladder', () => {
  it('counts calendar days with the limits of the contract', () => {
    const on = (date: string) => bucketOf(date, '2026-01-30')
    expect([on('2026-02-06'), on('2026-02-07'), on('2026-03-01'), on('2026-03-02'), on('2026-04-30'), on('2026-05-01'), on('2026-07-29'), on('2026-07-30')]).toEqual(['UP_TO_7', 'FROM_8_TO_30', 'FROM_8_TO_30', 'FROM_31_TO_90', 'FROM_31_TO_90', 'FROM_91_TO_180', 'FROM_91_TO_180', 'OVER_180'])
  })
  it('equals the maturity report of the bank', async () => {
    const client = createSimClient()
    for (const [productCode, amount] of [['TD-01M', '9000000.00'], ['TD-03M', '15000000.00'], ['TD-12M', '45000000.00']] as const) await must(client, 'TD_OPEN', { fromAccountNo: '003410000001', productCode, amount, instruction: 'ROLLOVER_ALL' })
    const { items } = await client.read('term-deposits', { size: 200 })
    client.demo!.actAs('AUDITOR01')
    const report = await client.read('reports/deposit-maturity', {})
    expect(ladderOf(items, '2026-01-30').map(({ bucket, count, principal }) => ({ bucket, count, principal }))).toEqual(report.buckets.map(({ bucket, count, principal }) => ({ bucket, count, principal })))
  })
  it('measures each bar against the largest class and leaves out ended deposits', () => {
    const one = (maturityDate: string, principal: string, status: Deposit['status'] = 'ACTIVE') => ({ maturityDate, principal, status })
    const rungs = ladderOf([one('2026-02-02', '10000000.00'), one('2026-04-30', '40000000.00'), one('2026-02-02', '90000000.00', 'BROKEN')], '2026-01-30')
    expect(rungs.map(({ count, share }) => [count, share])).toEqual([[1, 25], [0, 0], [1, 100], [0, 0], [0, 0]])
  })
})

describe('what the bank posts', () => {
  it('previews the placement', async () => {
    const client = createSimClient()
    const from = await accountOf(client, '003410000001')
    const { reference, result } = await must(client, 'TD_OPEN', { fromAccountNo: from.accountNo, productCode: 'TD-03M', amount: '25000000.00', instruction: 'PAYOUT' })
    // Only the number of the new account cannot be known before.
    expect(previewed(placementLines(from, '25000000.00'), result!.accountNo)).toEqual(await posted(client, reference))
  })

  it.each<[Instruction, string, string | undefined, string]>([
    // Net interest of the seeded deposit is 22,082, see above.
    ['PAYOUT', '10022082.00', undefined, 'MATURED'],
    ['ROLLOVER_PRINCIPAL', '22082.00', '10000000.00', 'ACTIVE'],
    ['ROLLOVER_ALL', '0.00', '10022082.00', 'ACTIVE'],
  ])('previews the maturity with %s', async (instruction, paid, nextPrincipal, status) => {
    const client = createSimClient()
    if (instruction !== 'ROLLOVER_PRINCIPAL') await must(client, 'TD_INSTRUCTION', { accountNo: DEPOSIT, instruction })
    const deposit = await depositOf(client, DEPOSIT)
    const linked = await accountOf(client, DINA)
    const yielded = yieldOf(deposit.principal, deposit.rate, 31, TAX)
    const outcome = outcomeOf(deposit, instruction, yielded)
    expect([outcome.paid, outcome.next?.principal]).toEqual([paid, nextPrincipal])

    await closeDays(client, 1) // the start of 2 February posts the maturity
    const journal = (await client.read('journals', { size: 200 })).items.find(({ txnCode }) => txnCode === 'TDM')!
    expect(previewed(maturityLines({ deposit, linked }, instruction, yielded))).toEqual(await posted(client, journal.reference))
    const after = await depositOf(client, DEPOSIT)
    expect(after.status).toBe(status)
    if (outcome.next) expect(after).toMatchObject({ principal: outcome.next.principal, startDate: outcome.next.startDate, maturityDate: outcome.next.maturityDate, rate: outcome.next.rate })
  })

  it('previews an early break and forfeits the interest', async () => {
    const client = createSimClient()
    const deposit = await depositOf(client, DEPOSIT)
    const linked = await accountOf(client, DINA)
    const { approvalId } = await must(client, 'TD_BREAK', { accountNo: DEPOSIT, reason: 'Hospital bill' })
    client.demo!.actAs('HEADTLR01')
    const { reference } = await must(client, 'APPROVE', { approvalId: approvalId! })
    // 28 days: 10,000,000 x 3.25% x 28 / 365 = 24,931.506849
    expect(previewed(breakLines({ deposit, linked }, deposit.accruedPosted))).toEqual(['D 001 2100 24932.00', 'C 001 5020 24932.00', `D 001 2030 ${DEPOSIT} 10000000.00`, `C 001 2010 ${DINA} 10000000.00`])
    expect(previewed(breakLines({ deposit, linked }, deposit.accruedPosted))).toEqual(await posted(client, reference!))
    expect((await accountOf(client, DINA)).ledgerBalance).toBe('22500000.00')
  })

  it('explains a source or an amount the bank would refuse', async () => {
    const source = await accountOf(createSimClient(), DINA)
    const text = (amount: string, account = source) => checkPlacement({ from: DINA, product: 'TD-03M', amount, instruction: 'PAYOUT' }, account).map(({ field, text: { en } }) => `${field}: ${en}`)
    expect(text('8.000.000')).toEqual([])
    expect(text('7.999.999')).toEqual(['amount: The minimum placement is Rp8.000.000.'])
    expect(text('12.500.001')).toEqual(['amount: Available balance is Rp12.500.000. Enter that amount or less.'])
    expect(text('8.000.000', { ...source, currency: 'USD' })).toHaveLength(1)
    expect(text('8.000.000', { ...source, restriction: 'DEBIT', status: 'DORMANT' })).toEqual([`from: ${errorText('ACCOUNT_RESTRICTED').en}`])
    expect(text('8.000.000', { ...source, kind: 'LOAN' })).toHaveLength(1)
  })
})

describe('deposit pages', () => {
  let client: BankClient
  beforeEach(() => {
    client = createSimClient()
  })
  const fill = async (user: ReturnType<typeof openApp>['user'], from: string, amount: string) => {
    await user.type(await screen.findByRole('combobox', { name: 'Debit account' }), from)
    await user.type(screen.getByLabelText('Amount'), amount)
  }
  const review = async (user: ReturnType<typeof openApp>['user']) => {
    await user.click(screen.getByRole('button', { name: /Review placement/ }))
    return within(await screen.findByRole('dialog', { name: 'Place this deposit' }))
  }

  it('places a deposit within the limit and shows the reference as evidence', async () => {
    const { user } = openApp('/deposits/new', client)
    await fill(user, '003410000001', '25000000')
    const value = within(await screen.findByRole('region', { name: 'Value at maturity' }))
    // 25,000,000 x 3.5% x 90 / 365 = 215,753.42; tax 43,150.6
    expect(await value.findByText('215.753')).toBeInTheDocument()
    expect(value.getByText('43.151')).toBeInTheDocument()
    expect(value.getByText('25.172.602')).toBeInTheDocument()
    const dialog = await review(user)
    expect(dialog.getByText('Within your authority of Rp50.000.000, so it posts as soon as you confirm.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Place deposit' }))
    expect(await screen.findByText('Placed with reference NX40019. The deposit earns interest from today.')).toBeInTheDocument()
    expect(window.location.hash).toBe('#/deposits/003500000001?reference=NX40019')
  })

  it('counts on the ladder what the list below shows', async () => {
    await must(client, 'TD_OPEN', { fromAccountNo: '003410000001', productCode: 'TD-01M', amount: '9000000.00', instruction: 'PAYOUT' })
    const ladder = async () => within(await screen.findByRole('table', { name: 'Maturity ladder' })).getAllByRole('row').slice(1).map((row) => row.textContent)
    const all = openApp('/deposits', client)
    expect((await ladder()).at(-1)).toBe('All active219.000.000')
    all.unmount()
    openApp('/deposits?branch=003', client)
    const rungs = await ladder()
    expect(rungs.at(-1)).toBe('All that match19.000.000')
    expect(rungs[0]).toBe('Up to 7 days00')
    expect(screen.getByText('No deposit matures within 7 days.')).toBeInTheDocument()
    expect(screen.getByText('1 deposit')).toBeInTheDocument()
  })

  it('sends an amount above the limit for approval', async () => {
    const { user } = openApp('/deposits/new', client)
    await fill(user, '003410000001', '50000001')
    const dialog = await review(user)
    expect(dialog.getByText('Your authority ends at Rp50.000.000. A second person has to approve: head teller or branch manager.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
    await waitFor(() => expect(window.location.hash).toBe('#/approvals/AP1'))
    expect((await client.read('term-deposits', {})).total).toBe(1)
  })

  it('explains a small amount and a missing account before anything is sent', async () => {
    const { user } = openApp('/deposits/new', client)
    // With Enter the focus is still in the field. Leaving it for the summary must not drop its error.
    await user.type(await screen.findByLabelText('Amount'), '7999999{Enter}')
    const summary = await screen.findByRole('alert', { name: /problem/i })
    expect(within(summary).getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['Choose the account to debit.', 'The minimum placement is Rp8.000.000.'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the form locked while the outcome is unknown, then finds the deposit with the same key', async () => {
    client.demo!.setNetwork('LOSE_REPLY')
    const { user } = openApp('/deposits/new', client)
    await fill(user, DINA, '8000000')
    await user.click((await review(user)).getByRole('button', { name: 'Place deposit' }))
    expect((await screen.findAllByText('No reply from the server')).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Amount')).toHaveAttribute('readonly')
    await user.click(screen.getByRole('button', { name: 'Check status' }))
    await waitFor(() => expect(window.location.hash).toBe('#/deposits/001500000002?reference=NX40019'))
    expect((await client.read('term-deposits', {})).total).toBe(2)
  })

  it('shows the refusal of the bank when the balance fell after the review', async () => {
    const { user } = openApp('/deposits/new', client)
    await fill(user, DINA, '10000000')
    const dialog = await review(user)
    // 12,500,000 minus 5,000,000 is less than the placement.
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '001400000002', amount: '5000000.00' })
    await user.click(dialog.getByRole('button', { name: 'Place deposit' }))
    expect((await screen.findAllByText('The available balance is not sufficient.')).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Amount')).not.toHaveAttribute('readonly')
    expect((await client.read('term-deposits', {})).total).toBe(1)
  })

  it('changes the instruction with the amounts in front and does not send the same one again', async () => {
    const { user } = openApp(`/deposits/${DEPOSIT}`, client)
    await user.click(await screen.findByRole('button', { name: 'Change instruction' }))
    const dialog = within(await screen.findByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Change instruction' }))
    expect(dialog.getByRole('group', { name: 'At maturity' })).toHaveAccessibleDescription('This is already the instruction. Choose another one.')
    await user.click(dialog.getByRole('radio', { name: 'Pay out' }))
    expect(dialog.getByText('The linked account receives Rp10.022.082. The deposit ends.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Change instruction' }))
    expect(await screen.findByText('The instruction is now: Pay out.')).toBeInTheDocument()
    expect((await depositOf(client, DEPOSIT)).instruction).toBe('PAYOUT')
  })

  it('shows what a break costs, sends it for approval and changes nothing before', async () => {
    const { user } = openApp(`/deposits/${DEPOSIT}`, client)
    await user.click(await screen.findByRole('button', { name: 'Break before maturity' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Interest given up, after tax').nextSibling).toHaveTextContent('22.082')
    await user.type(dialog.getByLabelText('Reason'), 'Hospital bill')
    await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
    await waitFor(() => expect(window.location.hash).toBe('#/approvals/AP1'))
    expect((await depositOf(client, DEPOSIT)).status).toBe('ACTIVE')
    window.location.hash = `/deposits/${DEPOSIT}`
    expect(await within(await screen.findByRole('region', { name: 'Open requests' })).findByRole('link', { name: 'AP1' })).toBeInTheDocument()
  })

  it('says that a closed day takes no posting, before anything is typed or sent', async () => {
    await endDay(client)
    const closed = /^The business day is not open for posting\./
    const { user } = openApp('/deposits/new', client)
    expect(await screen.findAllByText(closed)).toHaveLength(2) // the message line and the note beside the form
    window.location.hash = `/deposits/${DEPOSIT}`
    // The end of day of Friday adds the interest of the weekend, so the whole term is earned.
    expect((await screen.findByText('Earned up to 2 Feb 2026, IDR')).nextSibling).toHaveTextContent('27.603')
    expect(screen.getByText('31 of 31 days')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Break before maturity' }))
    expect(within(await screen.findByRole('dialog')).getByText(closed)).toBeInTheDocument()
    await user.keyboard('{Escape}')
    // An instruction posts nothing, so the bank takes it at any time.
    await user.click(screen.getByRole('button', { name: 'Change instruction' }))
    expect(within(await screen.findByRole('dialog')).queryByText(closed)).not.toBeInTheDocument()
  })

  it('believes a reference in the address only when the deposit carries it', async () => {
    openApp(`/deposits/${DEPOSIT}?reference=NX99999`, client)
    expect(await screen.findByText(whole(/^Matures on 2 Feb 2026, in 3 days\./))).toBeInTheDocument()
    expect(screen.queryByText(/NX99999/)).not.toBeInTheDocument()
  })

  it('filters by a rung of the ladder', async () => {
    await must(client, 'TD_OPEN', { fromAccountNo: '003410000001', productCode: 'TD-12M', amount: '9000000.00', instruction: 'PAYOUT' })
    const { user } = openApp('/deposits', client)
    await user.click(await screen.findByRole('button', { name: 'Over 180 days' }))
    const list = within(screen.getByRole('table', { name: 'Deposits' }))
    expect(list.getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['003-500-000001'])
  })

  it('tells a role without the permission who can serve the deposit', async () => {
    client.demo!.actAs('BRMGR01')
    openApp(`/deposits/${DEPOSIT}`, client)
    expect(await screen.findByText('Branch manager cannot do this. It can be done by: customer service, teller or head teller.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Break before maturity' })).not.toBeInTheDocument()
  })
})
