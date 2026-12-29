import { describe, expect, it } from 'vitest'
import { readAll } from '@/data/collect'
import { createSimClient } from '@/data/sim-client'
import { remarkIn } from '@/i18n/remark'
import { closeDays, must } from '../support/history'

const DINA = '001400000001'
const RAKA = '001400000002'
const id = (txnCode: string, narrative: string | null) => remarkIn('id', { txnCode, narrative })

describe('descriptions of journals', () => {
  it.each([
    ['OPN', 'Opening position 001 USD', 'Posisi awal Bandung, USD'],
    ['OPN', 'Opening loan principal', 'Saldo awal pokok pinjaman'],
    ['ACT', 'Term deposit accrual to 2026-01-30', 'Akrual bunga sampai 30 Jan 2026'],
  ])('reads %s "%s" of the seed in Indonesian', (txnCode, narrative, expected) => expect(id(txnCode, narrative)).toBe(expected))

  it('says nothing twice: a description that repeats the type is left out', () => {
    expect(id('TIL', 'Till open')).toBe('')
    expect(id('TRF', 'Internal transfer')).toBe('')
    expect(id('TRF', null)).toBe('')
  })

  it('never changes what a person typed, even when it reads like a sentence of the seed', () => {
    expect(id('DEP', 'Opening term deposit')).toBe('Opening term deposit')
    expect(id('REV', 'Return of money')).toBe('Return of money')
  })

  it('leaves no English sentence of the bank on an Indonesian page', async () => {
    const client = createSimClient()
    const as = (userId: string) => client.demo!.actAs(userId)
    const order = async () => (await must(client, 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '1234567888', beneficiaryName: 'Synthetic Person', amount: '100000.00' })).result!.orderId!
    await must(client, 'EXTERNAL_TRANSFER', { rail: 'SKNBI', fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '1234567890', beneficiaryName: 'Synthetic Person', amount: '100000.00' })
    for (const outcome of ['SETTLED', 'REJECTED'] as const) {
      as('TELLER01')
      const orderId = await order()
      as('BACKOFC01')
      const { approvalId } = await must(client, 'ORDER_RESOLVE', { orderId, outcome })
      as('BACKOFC02')
      await must(client, 'APPROVE', { approvalId: approvalId! })
    }
    as('SVCCHNL')
    for (const toAccountNo of [DINA, '999999999999']) await must(client, 'INCOMING_CREDIT', { rail: 'RTGS', toAccountNo, amount: '1250000', senderBank: 'BANK-C', senderName: 'Synthetic Sender' }, 'RAIL')
    as('TELLER01')
    await must(client, 'FX_DEAL', { fromAccountNo: '002420000001', toAccountNo: '002400000001', foreignAmount: '10.00' })
    await must(client, 'TD_OPEN', { fromAccountNo: DINA, productCode: 'TD-01M', amount: '10000000.00', instruction: 'PAYOUT' })
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '1000.00' })
    await closeDays(client, 25)
    as('AUDITOR01')
    const journals = await readAll(client, 'journals', {})
    const seen = new Set(journals.map(({ txnCode }) => txnCode))
    for (const code of ['OPN', 'EXO', 'EXS', 'EXI', 'SUS', 'REV', 'FXD', 'TDM', 'LNI', 'ACS', 'ACT']) expect(seen).toContain(code)
    // Only the names that the requests carried are left, and those of the seed in Indonesian.
    const words = new Set(journals.map((journal) => remarkIn('id', journal)))
    expect([...words].filter((text) => !/^(Posisi|Saldo|Akrual) /.test(text)).sort()).toEqual(['', 'Synthetic Person', 'Synthetic Sender'])
  })
})
