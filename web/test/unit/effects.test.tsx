import { cleanup, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import type { Operation, PayloadOf } from '@/data/contract'
import { createSimClient } from '@/data/sim-client'
import { languageStore } from '@/i18n/core'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'

const DINA = '001400000001'
const RAKA = '001400000002'
const BAHARI = '003410000001'
const OVER = '60000000.00'

interface Case<O extends Operation = Operation> {
  operation: O
  maker: string
  checker: string
  payload: PayloadOf<O>
  before?: (client: BankClient) => Promise<unknown>
}
const request = <O extends Operation>(operation: O, maker: string, checker: string, payload: PayloadOf<O>, before?: Case['before']): Case => ({ operation, maker, checker, payload, before }) as Case
const as = (client: BankClient, userId: string) => client.demo!.actAs(userId)
/** Asks, and lets the branch manager agree. Ends as the default teller. */
const approved = async <O extends Operation>(client: BankClient, maker: string, operation: O, payload: PayloadOf<O>) => {
  as(client, maker)
  const { approvalId } = await must(client, operation, payload)
  as(client, 'BRMGR01')
  await must(client, 'APPROVE', { approvalId: approvalId! })
  as(client, 'TELLER01')
}

/** Every operation that can wait for a second person, with a request that does. */
const CASES: readonly Case[] = [
  request('ACCOUNT_RESTRICT', 'CSR01', 'BRMGR01', { accountNo: DINA, restriction: 'DEBIT', reason: 'Card lost' }),
  request('ACCOUNT_REACTIVATE', 'CSR01', 'HEADTLR01', { accountNo: '001400000006', reason: 'Identified' }),
  request('ACCOUNT_CLOSE', 'CSR01', 'BRMGR01', { accountNo: '001400000005', payoutAccountNo: RAKA, reason: 'Moves abroad' }),
  request('HOLD_RELEASE', 'CSR01', 'BRMGR01', { holdId: 'HD1' }, async (client) => {
    as(client, 'CSR01')
    await must(client, 'HOLD_PLACE', { accountNo: DINA, amount: '500000.00', reason: 'Guarantee' })
  }),
  request('TILL_OPEN', 'TELLER02', 'HEADTLR01', { amount: OVER }),
  request('TILL_CLOSE', 'TELLER01', 'HEADTLR01', { countedAmount: '99700000.00' }),
  request('CASH_DEPOSIT', 'TELLER01', 'HEADTLR01', { accountNo: DINA, amount: OVER }),
  request('CASH_WITHDRAWAL', 'TELLER01', 'HEADTLR01', { accountNo: BAHARI, amount: OVER }),
  request('TRANSFER_INTERNAL', 'TELLER01', 'HEADTLR01', { fromAccountNo: BAHARI, toAccountNo: DINA, amount: OVER }),
  request('REVERSAL', 'TELLER01', 'HEADTLR01', { reference: 'NX40018', reason: 'Wrong receiver' }),
  request('VA_PAYMENT', 'TELLER01', 'HEADTLR01', { vaNo: '88001000000001', fromAccountNo: BAHARI, amount: OVER }),
  request('BILL_PAYMENT', 'TELLER01', 'HEADTLR01', { billerCode: 'PWR01', billReference: 'SYN-1', fromAccountNo: BAHARI, amount: OVER }),
  request('PAYROLL_BATCH', 'BACKOFC01', 'BACKOFC02', { fromAccountNo: BAHARI, batchName: 'January payroll', lines: [{ accountNo: DINA, amount: '2000000.00' }, { accountNo: '002400000001', amount: '3000000.00' }] }),
  request('EXTERNAL_TRANSFER', 'TELLER01', 'HEADTLR01', { rail: 'BIFAST', fromAccountNo: BAHARI, toBank: 'BANK-B', toAccountNo: '1234567890', beneficiaryName: 'Synthetic Person', amount: OVER }),
  request('ORDER_RESOLVE', 'BACKOFC01', 'BACKOFC02', { orderId: 'EX1', outcome: 'REJECTED' }, async (client) => {
    const { result } = await must(client, 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '1234567888', beneficiaryName: 'Synthetic Person', amount: '100000.00' })
    orderId = result!.orderId!
  }),
  request('SUSPENSE_RESOLVE', 'BACKOFC01', 'FINANCE01', { suspenseId: '', action: 'CREDIT_ACCOUNT', accountNo: RAKA }, async (client) => {
    as(client, 'SVCCHNL')
    const { result } = await must(client, 'INCOMING_CREDIT', { rail: 'RTGS', toAccountNo: '999999999999', amount: '1250000', senderBank: 'BANK-C', senderName: 'Synthetic Sender' }, 'RAIL')
    suspenseId = result!.suspenseId!
  }),
  request('TD_OPEN', 'TELLER01', 'HEADTLR01', { fromAccountNo: BAHARI, productCode: 'TD-03M', amount: OVER, instruction: 'ROLLOVER_ALL' }),
  request('TD_BREAK', 'TELLER01', 'HEADTLR01', { accountNo: '001500000001', reason: 'Hospital bill' }),
  request('LOAN_ORIGINATE', 'LOANOFC01', 'BRMGR01', { cifNo: '0010000001', productCode: 'LN-ANN', principal: '24000000.00', termMonths: 12, settlementAccountNo: DINA }),
  request('LOAN_REPAY', 'TELLER01', 'HEADTLR01', { loanAccountNo: '001700000002', fromAccountNo: BAHARI }, async (client) => {
    await approved(client, 'LOANOFC01', 'LOAN_ORIGINATE', { cifNo: '0010000001', productCode: 'LN-ANN', principal: '500000000.00', termMonths: 3, settlementAccountNo: DINA })
    // The money leaves the account the bank collects from, so the end of day finds too little for the first instalment.
    await approved(client, 'TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: BAHARI, amount: '490000000.00' })
    while ((await client.read('loans/{accountNo}', { accountNo: '001700000002' })).instalments[0]!.status === 'SCHEDULED') await closeDays(client, 1)
  }),
  request('LOAN_PAYOFF', 'TELLER01', 'HEADTLR01', { loanAccountNo: '001700000002', fromAccountNo: BAHARI }, async (client) => {
    await approved(client, 'LOANOFC01', 'LOAN_ORIGINATE', { cifNo: '0010000001', productCode: 'LN-ANN', principal: OVER, termMonths: 12, settlementAccountNo: DINA })
  }),
  request('FX_DEAL', 'TELLER01', 'HEADTLR01', { fromAccountNo: '002420000001', toAccountNo: '002400000001', foreignAmount: '4000.00' }),
  request('FX_RATE_SET', 'FINANCE01', 'FINANCE02', { currency: 'USD', rateDate: '2026-01-30', buy: '16700.000000', mid: '16800.000000', sell: '16900.000000' }),
  request('GL_JOURNAL', 'FINANCE01', 'FINANCE02', { narrative: 'Building maintenance', lines: [{ branch: '001', gl: '5900', currency: 'IDR', drCr: 'D', amount: '2500000.00' }, { branch: '000', gl: '1130', currency: 'IDR', drCr: 'C', amount: '2500000.00' }] }),
  request('PARAMETER_UPDATE', 'ADMIN01', 'ADMIN02', { key: 'risk.largeCash.idr', value: '400000000.00', reason: 'New policy' }),
]
let orderId = ''
let suspenseId = ''

/** Debit and credit of every entry on the page, without the names. */
const amountsIn = (tables: HTMLElement[]) =>
  tables.flatMap((table) =>
    within(within(table).getAllByRole('rowgroup')[1]!)
      .getAllByRole('row')
      .map((row) => within(row).getAllByRole('cell').map(({ textContent }) => textContent)),
  )

describe('what an approver reads', () => {
  it.each(CASES.map((one) => [one.operation, one] as const))('is words and entries for %s, and the entries are the ones that post', async (operation, { maker, checker, payload, before }) => {
    const client = createSimClient()
    await before?.(client)
    as(client, maker)
    const { approvalId, status } = await must(client, operation, { ...payload, ...(operation === 'ORDER_RESOLVE' && { orderId }), ...(operation === 'SUSPENSE_RESOLVE' && { suspenseId }) } as never)
    expect(status).toBe('PENDING_APPROVAL')
    as(client, checker)

    languageStore.set('id')
    openApp(`/approvals/${approvalId}`, client)
    expect(await screen.findByRole('button', { name: financial(operation) ? 'Setujui dan bukukan' : 'Setujui' })).toBeInTheDocument()
    const asked = await screen.findByRole('region', { name: 'Yang diminta' })
    const previews = financial(operation) ? await within(asked).findAllByRole('table') : []
    // A field name of the contract, a brace or a missing value would mean that the payload is shown as it is stored.
    expect(asked.textContent).not.toMatch(/[{}[\]]|undefined|null|[a-z][A-Z][a-z]+(No|Code|Name)\b/)
    expect(asked.textContent!.length).toBeGreaterThan(20)
    const expected = amountsIn(previews)
    cleanup()

    const { reference } = await must(client, 'APPROVE', { approvalId: approvalId! })
    if (!financial(operation)) return
    openApp(`/journal/${reference}`, client)
    const posted = amountsIn(await screen.findAllByRole('table', { name: /^Entri/ }))
    expect(expected.length).toBeGreaterThan(1)
    expect(expected).toEqual(posted)
  })
})
const CHANGES_ONLY: ReadonlySet<Operation> = new Set(['ACCOUNT_RESTRICT', 'ACCOUNT_REACTIVATE', 'HOLD_RELEASE', 'FX_RATE_SET', 'PARAMETER_UPDATE'])
const financial = (operation: Operation) => !CHANGES_ONLY.has(operation)
