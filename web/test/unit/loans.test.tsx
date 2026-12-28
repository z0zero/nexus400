import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { accrualBasis, checkApplication, collectionOf, disbursementLines, dueInstalments, nextInstalment, payoffLines, planOf, repaymentLines, TERMS } from '@/pages/loans/rules'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'
import { posted, previewed } from '../support/lines'

const LOAN = '001700000001'
const DINA = '001400000001'
const RAKA = '001400000002'
const BAHARI = '003410000001'
const terms = { rate: TERMS.rate, startDate: '2026-01-30' }
const inRupiah = (amount: number) => `${amount}.00`

/** Leaves too little on the settlement account, so the end-of-day collection of 2 February fails. */
async function missInstalment(client: BankClient, daysLate: number) {
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: RAKA, toAccountNo: DINA, amount: '7000000.00' })
  await closeDays(client, 1 + daysLate)
}

describe('repayment plan', () => {
  it('matches a plan of three months calculated by hand', () => {
    // i = 0.01, f = 1.030301, payment = 10,000,000 × 0.01 × 1.030301 / 0.030301 = 3,400,221.1
    const plan = planOf({ ...terms, principal: '10000000.00', termMonths: 3 })
    expect(plan.payment).toBe('3400221.00')
    expect(plan.instalments).toEqual([
      { number: 1, dueDate: '2026-02-28', principal: '3300221.00', interest: '100000.00', total: '3400221.00', balance: '6699779.00' },
      { number: 2, dueDate: '2026-03-30', principal: '3333223.00', interest: '66998.00', total: '3400221.00', balance: '3366556.00' },
      { number: 3, dueDate: '2026-04-30', principal: '3366556.00', interest: '33666.00', total: '3400222.00', balance: '0.00' },
    ])
    expect([plan.totalInterest, plan.fee]).toEqual(['200664.00', '100000.00'])
  })

  it('divides evenly without interest and lets the last instalment take the rest', () => {
    const { payment, instalments } = planOf({ principal: '1000000.00', rate: '0.000000', termMonths: 3, startDate: '2026-01-31' })
    expect(payment).toBe('333333.00')
    expect(instalments.map(({ total }) => total)).toEqual(['333333.00', '333333.00', '333334.00'])
    expect(instalments.map(({ dueDate }) => dueDate)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30'])
  })

  it('is the plan the loan in the books was given', async () => {
    const loan = await createSimClient().read('loans/{accountNo}', { accountNo: LOAN })
    const plan = planOf(loan)
    expect(plan.payment).toBe(loan.payment)
    expect(plan.instalments.map(({ number, dueDate, principal, interest }) => ({ number, dueDate, principal, interest }))).toEqual(loan.instalments.map(({ number, dueDate, principal, interest }) => ({ number, dueDate, principal, interest })))
    expect(nextInstalment(loan, '2026-01-30')).toMatchObject({ number: 1, dueDate: '2026-02-02', total: '1066185.00' })
    expect(nextInstalment(loan, '2026-02-02')).toMatchObject({ number: 2 })
  })
})

describe('penalty and payoff', () => {
  const instalment = { number: 1, dueDate: '2026-02-02', principal: '946185.00', interest: '120000.00', penalty: null, status: 'DUE' as const, recognisedOn: '2026-02-02', paidOn: null, paidReference: null }

  it('charges the penalty per day on principal and interest', () => {
    expect(collectionOf(instalment, '5.000000', '2026-02-02')).toMatchObject({ days: 0, penalty: '0.00', total: '1066185.00' })
    // 1,066,185 × 5 × 1 / 36500 = 146.05 and × 3 = 438.16
    expect(collectionOf(instalment, '5.000000', '2026-02-03')).toMatchObject({ days: 1, penalty: '146.00', total: '1066331.00' })
    expect(collectionOf(instalment, '5.000000', '2026-02-05')).toMatchObject({ days: 3, penalty: '438.00', total: '1066623.00' })
  })

  it('explains the quote of the bank', async () => {
    const loan = await createSimClient().read('loans/{accountNo}', { accountNo: LOAN })
    expect(accrualBasis(loan, '2026-01-30')).toEqual({ principal: '12000000.00', days: 28, from: '2026-01-02' })
    // 12,000,000 × 12 × 28 / 36500 = 110,465.75
    expect(loan.payoffQuote).toMatchObject({ principal: '12000000.00', interestDue: '0.00', accruedInterest: '110466.00', penalty: '0.00', total: '12110466.00' })
  })
})

describe('previews equal the postings', () => {
  it('of a disbursement', async () => {
    const client = createSimClient()
    const [settlement, day] = [await client.read('accounts/{accountNo}', { accountNo: DINA }), await client.read('system/business-day', {})]
    const plan = planOf({ ...terms, principal: '24000000.00', termMonths: 12, startDate: day.businessDate })
    client.demo!.actAs('LOANOFC01')
    const { approvalId } = await must(client, 'LOAN_ORIGINATE', { cifNo: settlement.cifNo, productCode: 'LN-ANN', principal: '24000000.00', termMonths: 12, settlementAccountNo: DINA })
    client.demo!.actAs('BRMGR01')
    const { reference } = await must(client, 'APPROVE', { approvalId: approvalId! })
    const journal = await client.read('journals/{reference}', { reference: reference! })
    const accountNo = journal.lines[0]!.accountNo!
    expect(previewed(disbursementLines(settlement, '24000000.00', plan.fee), accountNo)).toEqual(await posted(client, reference))
    const loan = await client.read('loans/{accountNo}', { accountNo })
    expect([loan.payment, loan.instalments.map(({ principal, interest, dueDate }) => [principal, interest, dueDate])]).toEqual([plan.payment, plan.instalments.map(({ principal, interest, dueDate }) => [principal, interest, dueDate])])
  })

  it('of a late repayment from another branch, penalty included', async () => {
    const client = createSimClient()
    await missInstalment(client, 1)
    const loan = await client.read('loans/{accountNo}', { accountNo: LOAN })
    const { businessDate } = loan.payoffQuote!
    const [due, ...later] = dueInstalments(loan, businessDate)
    expect([businessDate, due?.penalty, later]).toEqual(['2026-02-03', '146.00', []])
    const from = await client.read('accounts/{accountNo}', { accountNo: BAHARI })
    const { reference } = await must(client, 'LOAN_REPAY', { loanAccountNo: LOAN, fromAccountNo: BAHARI })
    const lines = await posted(client, reference)
    expect(previewed(repaymentLines(from, loan, due!))).toEqual(lines)
    expect(lines).toHaveLength(6)
  })

  it('of a payoff with an unpaid instalment', async () => {
    const client = createSimClient()
    await missInstalment(client, 1)
    const loan = await client.read('loans/{accountNo}', { accountNo: LOAN })
    const quote = loan.payoffQuote!
    // 11,053,815 not yet due × 12 × 1 / 36500 = 3,634.13; the penalty is the one of the repayment
    expect(quote).toMatchObject({ principal: '12000000.00', interestDue: '120000.00', accruedInterest: '3634.00', penalty: '146.00', total: '12123780.00' })
    expect(accrualBasis(loan, quote.businessDate)).toEqual({ principal: '11053815.00', days: 1, from: '2026-02-02' })
    const from = await client.read('accounts/{accountNo}', { accountNo: DINA })
    const { reference } = await must(client, 'LOAN_PAYOFF', { loanAccountNo: LOAN, fromAccountNo: DINA })
    expect(previewed(payoffLines(from, loan, quote))).toEqual(await posted(client, reference))
  })
})

describe('checks before a request', () => {
  it('names every problem of an application', async () => {
    const client = createSimClient()
    const account = await client.read('accounts/{accountNo}', { accountNo: DINA })
    const fields = (draft: Parameters<typeof checkApplication>[0], branch = '001') => checkApplication(draft, account, branch).map(({ field, text }) => [field, text.en])
    expect(fields({ settlement: DINA, principal: '1.000.000', term: '3' })).toEqual([])
    expect(fields({ settlement: DINA, principal: '999.999', term: '61' })).toEqual([
      ['principal', 'Enter a principal from Rp1.000.000 to Rp500.000.000.'],
      ['term', 'Enter a term from 3 to 60 months.'],
    ])
    expect(fields({ settlement: DINA, principal: '1.000.000', term: '3' }, '002')).toEqual([['settlement', 'This operation belongs to another branch.']])
    expect(checkApplication({ settlement: '', principal: '', term: '' }, undefined, '001')).toHaveLength(3)
    expect(inRupiah(1_000_000)).toBe(TERMS.minPrincipal)
  })
})

describe('loan pages', () => {
  it('pays a late instalment and shows its journal', async () => {
    const client = createSimClient()
    await missInstalment(client, 1)
    const { user } = openApp('/loans', client)
    expect(await screen.findByText('1 unpaid since 2 Feb 2026')).toBeVisible()
    await user.click(screen.getByRole('link', { name: '001-700-000001' }))
    expect(await screen.findByText('Instalment 1: 1.066.185 × 5% × 1 day ÷ 365 = 146')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Repay instalment 1' }))
    const dialog = within(await screen.findByRole('dialog'))
    const source = dialog.getByRole('combobox', { name: 'Pay from' })
    expect(source).toHaveValue('001-400-000002')
    await user.click(dialog.getByRole('button', { name: 'Post repayment' }))
    expect(await dialog.findByText(/^The available balance is Rp\d{3}\.\d{3}\. Choose another account\.$/)).toBeVisible()
    await waitFor(() => expect(source).toHaveFocus())
    await user.clear(source)
    await user.type(source, DINA)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(dialog.getByRole('row', { name: /Loan penalty income/ })).toHaveTextContent('146'))
    expect(dialog.getByText(/^Dina Laras pays, but the borrower is Raka Putra\./)).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Post repayment' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Transaction NX4/ })).toBeVisible()
    const loan = await client.read('loans/{accountNo}', { accountNo: LOAN })
    expect(loan).toMatchObject({ dueCount: 0, outstanding: '11053815.00' })
  })

  it('keeps an open outcome of a payoff over a reload and settles it once', async () => {
    const client = createSimClient()
    client.demo!.setNetwork('LOSE_REPLY')
    const first = openApp(`/loans/${LOAN}`, client)
    await first.user.click(await screen.findByRole('button', { name: 'Pay off loan' }))
    const source = within(await screen.findByRole('dialog')).getByRole('combobox', { name: 'Pay from' })
    await first.user.clear(source)
    await first.user.type(source, BAHARI)
    await first.user.keyboard('{Escape}')
    await first.user.click(screen.getByRole('button', { name: 'Post payoff' }))
    await screen.findByRole('group', { name: 'No reply from the server' })
    first.unmount()
    const second = openApp(`/loans/${LOAN}`, client)
    await second.user.click(await screen.findByRole('button', { name: 'Check status' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Transaction NX4/ })).toBeVisible()
    expect((await client.read('journals', { txnCode: 'LNO' })).total).toBe(1)
  })

  it('explains who may do what', async () => {
    const client = createSimClient()
    openApp('/loans/new', client)
    expect(await screen.findByRole('heading', { name: 'Your role cannot open this page' })).toBeVisible()
    client.demo!.actAs('BRMGR01')
    window.location.hash = '/loans'
    expect(await screen.findByText(/New loans are requested by a loan officer/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'New loan' })).toBeNull()
    // Said also while no instalment is due, because the loan can be paid off on any day.
    window.location.hash = `/loans/${LOAN}`
    expect(await screen.findByText('Repayment and payoff are posted by a teller, a head teller or a loan officer.')).toBeVisible()
  })

  it('requests a loan and waits for the manager', async () => {
    const client = createSimClient()
    client.demo!.actAs('LOANOFC01')
    const { user } = openApp('/loans/new', client)
    await user.type(await screen.findByRole('combobox', { name: 'Settlement account' }), DINA)
    await user.keyboard('{Escape}')
    await user.type(screen.getByLabelText('Principal, IDR'), '24000000')
    expect(await screen.findByRole('row', { name: /^1 28 Feb 2026 2.132.371 240.000 1.892.371 22.107.629/ })).toBeVisible()
    await user.keyboard('{Enter}')
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByRole('row', { name: /Fee income/ })).toHaveTextContent('240.000')
    await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Approval request AP/ })).toBeVisible()
    expect((await client.read('loans', {})).total).toBe(1)
    // The manager sees the same terms and entries.
    expect(await screen.findByText('Rp2.132.371')).toBeVisible()
    expect(screen.getByRole('row', { name: /Fee income/ })).toHaveTextContent('240.000')
  })
})
