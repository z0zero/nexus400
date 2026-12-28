import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'
import { must } from '../support/history'

const LOAN = { cifNo: '0010000001', productCode: 'LN-ANN', principal: '6000000.00', termMonths: 12, settlementAccountNo: '001400000001' }
const asked = /^A request of this kind already waits for approval: AP1$/

describe('a request that waits for a second person', () => {
  it('is named before the same transaction is reversed again', async () => {
    const client = createSimClient()
    const { reference } = await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '250000.00' })
    await must(client, 'REVERSAL', { reference: reference!, reason: 'Wrong beneficiary' })
    const { user } = openApp(`/journal/${reference}`, client)
    await user.click(await screen.findByRole('button', { name: 'Request reversal' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText((_, element) => element?.tagName === 'P' && asked.test(element.textContent))).toBeInTheDocument()
    expect(dialog.getByRole('link', { name: 'AP1' })).toHaveAttribute('href', '#/approvals/AP1')
  })

  it('stands on the page of its area for the person who sent it, and for nobody else', async () => {
    const client = createSimClient()
    client.demo!.actAs('LOANOFC01')
    await must(client, 'LOAN_ORIGINATE', LOAN)
    client.demo!.actAs('FINANCE01')
    await must(client, 'FX_RATE_SET', { currency: 'USD', rateDate: '2026-01-30', buy: '16700.000000', mid: '16800.000000', sell: '16900.000000' })
    const title = { name: 'You have 1 request waiting for approval' }

    const exchange = openApp('/fx', client)
    expect(within(await screen.findByRole('group', title)).getByRole('link')).toHaveAttribute('href', '#/approvals/AP2')
    exchange.unmount()

    client.demo!.actAs('LOANOFC01')
    const own = openApp('/loans', client)
    expect(within(await screen.findByRole('group', title)).getByRole('link')).toHaveTextContent('Rp6.000.000')
    own.unmount()

    client.demo!.actAs('BRMGR01')
    openApp('/loans', client)
    await screen.findByRole('table', { name: 'Loans' })
    expect(screen.queryByRole('group', title)).not.toBeInTheDocument()
  })

  it('is named before a large loan is paid off again', async () => {
    const client = createSimClient()
    client.demo!.actAs('LOANOFC01')
    const { approvalId } = await must(client, 'LOAN_ORIGINATE', { ...LOAN, principal: '300000000.00' })
    client.demo!.actAs('BRMGR01')
    const loan = (await must(client, 'APPROVE', { approvalId: approvalId! })).result!.accountNo!
    client.demo!.actAs('TELLER01')
    // The payoff of 300 million is above the authority of a teller.
    await must(client, 'LOAN_PAYOFF', { loanAccountNo: loan, fromAccountNo: '003410000001' })
    const { user } = openApp(`/loans/${loan}`, client)
    await user.click(await screen.findByRole('button', { name: 'Pay off loan' }))
    expect(await within(await screen.findByRole('dialog')).findByRole('link', { name: 'AP2' })).toHaveAttribute('href', '#/approvals/AP2')
  })
})
