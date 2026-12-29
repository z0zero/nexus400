import { act, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { approversFor } from '@/data/catalog'
import { createSimClient } from '@/data/sim-client'
import { checkPlacement } from '@/pages/deposits/rules'
import { checkDeal, checkRate } from '@/pages/fx/rules'
import { checkTransfer } from '@/pages/transfer/rules'
import { openApp, setWidth } from '../support/app'
import { must } from '../support/history'

const DINA = '001400000001'

describe('who may approve', () => {
  it('leaves out the roles whose authority does not cover the amount', () => {
    expect(approversFor('CASH_DEPOSIT')).toEqual(['HEAD_TELLER', 'BRANCH_MANAGER'])
    expect(approversFor('CASH_DEPOSIT', '250000000.00')).toEqual(['HEAD_TELLER', 'BRANCH_MANAGER'])
    expect(approversFor('CASH_DEPOSIT', '250000000.01')).toEqual(['BRANCH_MANAGER'])
    expect(approversFor('CASH_DEPOSIT', '5000000000.01')).toEqual([])
    expect(approversFor('TRANSFER_INTERNAL', '15000.01', 'USD')).toEqual(['BRANCH_MANAGER'])
  })

  it('agrees with the engine on the highest amount a head teller approves', async () => {
    for (const [amount, able] of [['250000000.00', true], ['250000001.00', false]] as const) {
      const client = createSimClient()
      client.demo!.actAs('TELLER01')
      const { approvalId } = await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount })
      client.demo!.actAs('HEADTLR01')
      const approved = must(client, 'APPROVE', { approvalId: approvalId! })
      if (able) await expect(approved).resolves.toMatchObject({ status: 'POSTED' })
      else await expect(approved).rejects.toThrow('AUTHORITY_INSUFFICIENT')
      expect(approversFor('CASH_DEPOSIT', amount).includes('HEAD_TELLER')).toBe(able)
    }
  })
})

describe('the policy on the page', () => {
  beforeEach(() => setWidth(1024))
  const field = (id: string) => document.getElementById(id) as HTMLInputElement

  it('names only the people who can decide this amount, before and after sending', async () => {
    const { user, client } = openApp('/till/deposit')
    await waitFor(() => expect(field('cash-web-amount')).toBeInTheDocument())
    await user.type(field('cash-web-account'), '001-400-000001')
    await user.type(field('cash-web-amount'), '300000000')
    expect(await screen.findByText('Your authority ends at Rp50.000.000. A second person has to approve: branch manager.')).toBeInTheDocument()
    const { approvalId } = await must(client, 'CASH_DEPOSIT', { accountNo: DINA, amount: '300000000.00' })
    act(() => {
      window.location.hash = `/approvals/${approvalId}`
    })
    expect(await screen.findByText('You made this request, so another person must decide it. It can be approved by: branch manager.')).toBeInTheDocument()
  })

  it('says that nobody can approve an amount above every authority', async () => {
    const { user } = openApp('/till/deposit')
    await waitFor(() => expect(field('cash-web-amount')).toBeInTheDocument())
    await user.type(field('cash-web-account'), '001-400-000001')
    await user.type(field('cash-web-amount'), '6000000000')
    expect(await screen.findByText(/nobody can approve it/)).toBeInTheDocument()
  })

  it('says before anything is typed that a closed business day takes no posting', async () => {
    const client = createSimClient()
    await must(client, 'TILL_CLOSE', { countedAmount: '100000000.00' })
    client.demo!.actAs('OPER01')
    await must(client, 'BATCH_RUN', { kind: 'EOD', businessDate: '2026-01-30' })
    client.demo!.actAs('TELLER01')
    openApp('/payments/qris', client)
    expect(await screen.findByText(/^The business day is not open for posting\. You can prepare the request/)).toBeInTheDocument()
  })
})

describe('a problem that compares two fields', () => {
  beforeEach(() => setWidth(1024))
  const field = (id: string) => document.getElementById(id) as HTMLInputElement

  it('goes when either of them is corrected', async () => {
    const { user } = openApp('/till/deposit')
    await waitFor(() => expect(field('cash-web-account')).toBeInTheDocument())
    await user.type(field('cash-web-account'), '001-400-000001')
    await user.type(field('cash-web-amount'), '1000000')
    await user.type(field('cash-web-pieces-100000'), '9')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(field('cash-web-pieces-100000')).toHaveAttribute('aria-invalid', 'true'))
    await user.clear(field('cash-web-amount'))
    await user.type(field('cash-web-amount'), '900000')
    expect(field('cash-web-pieces-100000')).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText(/The notes add up to Rp900\.000/)).toBeNull()
  })

  it('goes when the account that gives the currency is corrected', async () => {
    const { user } = openApp('/transfer')
    await waitFor(() => expect(field('transfer-web-from')).toBeInTheDocument())
    await user.type(field('transfer-web-from'), '001-400-000001')
    await user.type(field('transfer-web-to'), '001-400-000002')
    await user.type(field('transfer-web-amount'), '100,50')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(field('transfer-web-amount')).toHaveAttribute('aria-invalid', 'true'))
    await user.clear(field('transfer-web-from'))
    await user.type(field('transfer-web-from'), '001-420-000001')
    expect(field('transfer-web-amount')).not.toHaveAttribute('aria-invalid')
  })

  it('names the other field on every form that compares two', async () => {
    const client = createSimClient()
    const read = (accountNo: string) => client.read('accounts/{accountNo}', { accountNo })
    const [dina, dollars, raka] = [await read(DINA), await read('001420000001'), await read('001400000002')]
    const usd = (await client.read('fx/rates', {})).items.find(({ currency }) => currency === 'USD')
    const against = (problems: readonly { field: string; against?: readonly string[] | undefined }[]) => problems.map((problem) => [problem.field, problem.against])

    const transfer = { from: DINA, to: DINA, amount: '900000000', narrative: '' }
    expect(against(checkTransfer(transfer, dina, dina))).toEqual([['to', ['from']], ['amount', ['from']]])
    expect(against(checkTransfer({ ...transfer, amount: '1' }, dina, dollars))).toEqual([['to', ['from']]])
    expect(against(checkTransfer({ ...transfer, to: '001400000002', amount: '100,50' }, dina, raka))).toEqual([['amount', ['from']]])
    const placement = { from: DINA, product: 'TD-01M', instruction: 'PAYOUT' }
    expect(against(checkPlacement({ ...placement, amount: '1' }, dina))).toEqual([['amount', ['product']]])
    expect(against(checkPlacement({ ...placement, amount: '900000000' }, dina))).toEqual([['amount', ['from']]])
    expect(against(checkDeal({ from: '001420000001', to: DINA, amount: '9000' }, dollars, dina, usd))).toEqual([['amount', ['from', 'to']]])
    expect(against(checkDeal({ from: '001420000001', to: '', amount: '10' }, dollars, undefined, usd))).toEqual([['to', ['from']]])
    expect(against(checkRate({ currency: 'USD', rateDate: '', buy: '9', mid: '8', sell: '7' }, '2026-01-30'))).toEqual([['buy', ['mid']], ['sell', ['mid']]])
    // A field that is wrong by itself waits for its own correction.
    expect(against(checkTransfer({ ...transfer, to: '001400000002', amount: '' }, dina, raka))).toEqual([['amount', undefined]])
  })
})
