import { describe, expect, it } from 'vitest'
import { readAll } from '@/data/collect'
import { createSimClient } from '@/data/sim-client'
import { remarkIn } from '@/i18n/remark'
import { closeDays, must } from '../support/history'

const DINA = '001400000001'
const RAKA = '001400000002'
const id = (txnCode: string, narrative: string | null, reversalOf?: string) => remarkIn('id', { txnCode, narrative, reversalOf })

describe('descriptions the bank writes itself', () => {
  it.each([
    ['OPN', 'Opening position 001 USD', 'Posisi awal Bandung, USD'],
    ['OPN', 'Opening loan principal', 'Saldo awal pokok pinjaman'],
    ['PAY', 'Payroll January at 5', 'Penggajian January at 5'],
    ['FXD', 'Customer sells USD at 16725.000000', 'Nasabah menjual USD dengan kurs 16.725,00'],
    ['EXO', 'BI-FAST to BANK-B 1234567890 Synthetic Person', 'BI-FAST ke BANK-B 1234567890 Synthetic Person'],
    ['EXI', 'RTGS from BANK-C Synthetic Sender', 'RTGS dari BANK-C Synthetic Sender'],
    ['SUR', 'Suspense SP1 returned', 'Suspense SP1 dikembalikan'],
    ['REV', 'Rejected by rail: EX1', 'Ditolak jaringan: EX1'],
    ['REV', 'Return of PO4', 'Ditolak jaringan: PO4'],
    ['REV', 'Return of money', 'Return of money'],
    ['SUR', 'Credit of SP1', 'Suspense SP1 dikreditkan'],
    ['SUR', 'Return of SP1', 'Suspense SP1 dikembalikan'],
    ['VAP', 'Payment to 88001000000001', 'Virtual account 88001000000001'],
    ['LNI', 'Instalment 2 of 001700000001 due 2026-02-28', 'Angsuran 2 dari 001-700-000001, jatuh tempo 28 Feb 2026'],
    ['TDM', 'Term deposit maturity 2026-02-02', 'Deposito jatuh tempo 2 Feb 2026'],
    ['ACT', 'Term deposit accrual to 2026-01-30', 'Akrual bunga sampai 30 Jan 2026'],
    ['YEC', 'Year-end closing 2026', 'Tutup buku akhir tahun 2026'],
  ])('reads %s "%s" in Indonesian', (txnCode, narrative, expected) => expect(id(txnCode, narrative)).toBe(expected))

  it('says nothing twice: a description that repeats the type is left out', () => {
    expect(id('TIC', 'Till close')).toBe('')
    expect(id('TRF', 'Internal transfer')).toBe('')
    expect(id('TRF', null)).toBe('')
  })

  it('never changes what a person typed, even when it reads like a sentence of the bank', () => {
    expect(id('TRF', 'Payroll January')).toBe('Payroll January')
    expect(id('GLJ', 'Settlement of EX1')).toBe('Settlement of EX1')
    expect(id('DEP', 'Opening term deposit')).toBe('Opening term deposit')
  })

  it('keeps the reason of a reversal as it was typed', () => {
    expect(id('REV', 'Reversal of NX40018: Wrong receiver')).toBe('Pembalikan NX40018: Wrong receiver')
    expect(id('REV', 'Reversal of NX40018: Wrong receiver', 'NX40018')).toBe('Wrong receiver')
  })

  it('leaves no English sentence of the engine on an Indonesian page', async () => {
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
    const english = journals.map((journal) => remarkIn('id', journal)).filter((text) => /\b(from|to|of|at|due|opening|interest|accrual|settlement|rejected|withdrawn|reversal|sells|buys|maturity|instalment|customer|account no)\b/i.test(text))
    expect([...new Set(english)]).toEqual([])
  })
})
