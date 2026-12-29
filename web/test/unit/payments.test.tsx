import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import type { Account, Operation, PayloadOf, ServiceChannel } from '@/data/contract'
import { newRequestKey } from '@/data/intent'
import type { QueryState } from '@/data/query'
import { createSimClient } from '@/data/sim-client'
import { EXAMPLES, recordingAdapter, repeat } from '@/pages/payments/adapters'
import { exchanges } from '@/pages/payments/desks'
import { checkLines, parsePayroll, payrollFee, totalOf } from '@/pages/payments/payroll'
import { payrollLines, returnedLines, settlementLines, suspenseLines } from '@/pages/payments/postings'
import { checkPayment, checkRequest, chosenRail, EMPTY_PAYMENT, feeFor, limitOn, linesFor, payloadFor, readParties, suggestedRail, type PaymentDraft, type PaymentOperation } from '@/pages/payments/rules'
import { openApp, setWidth } from '../support/app'
import { must } from '../support/history'
import { posted, previewed } from '../support/lines'

const DINA = '001400000001'
const RAKA = '001400000002'
const TIRTA = '001410000001'
const SARI = '001400000005'
const BIMA = '002400000001'
const BAHARI = '003410000001'

const accountOf = (client: BankClient, accountNo: string) => client.read('accounts/{accountNo}', { accountNo })
const draftOf = (fields: Partial<PaymentDraft>): PaymentDraft => ({ ...EMPTY_PAYMENT, ...fields })
const actAs = (client: BankClient, userId: string) => client.demo!.actAs(userId)
const approve = (client: BankClient, approvalId: string | null | undefined) => must(client, 'APPROVE', { approvalId: approvalId ?? '' })
const problemsAt = (problems: ReturnType<typeof checkPayment>) => problems.map(({ field }) => field)

/** What the page would show for a draft, and then what the bank posts for the payload the page sends. */
async function compare(client: BankClient, operation: PaymentOperation, draft: PaymentDraft, channel?: ServiceChannel) {
  const preview = previewed(linesFor(operation, draft, await readParties(client, operation, draft)))
  const payload = payloadFor(operation, draft)
  if (!channel) {
    const result = await must(client, operation, payload)
    return { preview, journal: await posted(client, result.reference), result }
  }
  const outcome = await client.demo!.senderAs().command(operation, payload, { requestKey: newRequestKey(), channel })
  if (outcome.kind !== 'RESULT' || outcome.result.error) throw new Error(JSON.stringify(outcome))
  return { preview, journal: await posted(client, outcome.result.reference), result: outcome.result }
}

async function send<O extends Operation>(client: BankClient, channel: ServiceChannel, operation: O, payload: PayloadOf<O>) {
  const outcome = await client.demo!.senderAs().command(operation, payload, { requestKey: newRequestKey(), channel })
  if (outcome.kind !== 'RESULT') throw new Error(outcome.kind)
  return outcome.result
}

const abroad = { from: '001-400-000001', bank: 'Synthetic Bank', name: 'Synthetic Beneficiary', amount: '1.000.000' }

describe('the preview equals the posting', () => {
  it('sends 1.000.000 over BI-FAST with its fee of 2.500 and settles it', async () => {
    const client = createSimClient()
    const { preview, journal, result } = await compare(client, 'EXTERNAL_TRANSFER', draftOf({ ...abroad, to: '1234567890' }))
    const outgoing = [`D 001 2010 ${DINA} 1000000.00`, 'C 000 2310 1000000.00', `D 001 2010 ${DINA} 2500.00`, 'C 001 4010 2500.00', 'D 000 1900 1000000.00', 'C 001 1900 1000000.00']
    expect(preview).toEqual(outgoing)
    expect(journal).toEqual(outgoing)
    const order = (await client.read('payments/orders', {})).items[0]!
    expect(order).toMatchObject({ orderId: result.result?.orderId, rail: 'BIFAST', status: 'SETTLED', fee: '2500.00' })
    const settlement = ['D 000 2310 1000000.00', 'C 000 1110 1000000.00']
    expect(previewed(settlementLines('BIFAST', '1000000.00'))).toEqual(settlement)
    expect(await posted(client, order.settlementReference)).toEqual(settlement)
    expect((await accountOf(client, DINA)).availableBalance).toBe('11497500.00') // 12.500.000 - 1.000.000 - 2.500
  })

  it('gets amount and fee back when the other bank rejects', async () => {
    const client = createSimClient()
    const from = await accountOf(client, DINA)
    await compare(client, 'EXTERNAL_TRANSFER', draftOf({ ...abroad, to: '1234567999' }))
    const order = (await client.read('payments/orders', {})).items[0]!
    expect(order.status).toBe('REJECTED')
    const back = [`C 001 2010 ${DINA} 1000000.00`, 'D 000 2310 1000000.00', `C 001 2010 ${DINA} 2500.00`, 'D 001 4010 2500.00', 'C 000 1900 1000000.00', 'D 001 1900 1000000.00']
    expect(previewed(returnedLines(from, order.amount, order.fee))).toEqual(back)
    expect(await posted(client, order.settlementReference)).toEqual(back)
    expect((await accountOf(client, DINA)).availableBalance).toBe('12500000.00')
  })

  it('pays an invoice in Surabaya through its virtual account', async () => {
    const client = createSimClient()
    const { preview, journal } = await compare(client, 'VA_PAYMENT', draftOf({ virtual: '88003000000001', from: DINA, amount: '1.500.000' }))
    const expected = [`D 001 2010 ${DINA} 1500000.00`, `C 003 2020 ${BAHARI} 1500000.00`, 'C 001 1900 1500000.00', 'D 003 1900 1500000.00']
    expect(preview).toEqual(expected)
    expect(journal).toEqual(expected)
  })

  it('pays a bill that empties the account to the last rupiah', async () => {
    const client = createSimClient()
    const draft = draftOf({ biller: 'PWR01', reference: 'SYN-2026-01', from: SARI, amount: '997.500' })
    expect(checkPayment('BILL_PAYMENT', draft, await readParties(client, 'BILL_PAYMENT', draft))).toEqual([])
    const more = { ...draft, amount: '997.501' }
    expect(problemsAt(checkPayment('BILL_PAYMENT', more, await readParties(client, 'BILL_PAYMENT', more)))).toEqual(['amount'])
    const { preview, journal } = await compare(client, 'BILL_PAYMENT', draft)
    const expected = [`D 001 2010 ${SARI} 997500.00`, 'C 000 2400 997500.00', `D 001 2010 ${SARI} 2500.00`, 'C 001 4010 2500.00', 'D 000 1900 997500.00', 'C 001 1900 997500.00']
    expect(preview).toEqual(expected)
    expect(journal).toEqual(expected)
    expect((await accountOf(client, SARI)).availableBalance).toBe('0.00')
  })

  it('pays a merchant without a fee', async () => {
    const client = createSimClient()
    const { preview, journal } = await compare(client, 'QRIS_PAYMENT', draftOf({ merchant: 'QR0001', from: DINA, amount: '45.000' }))
    const expected = [`D 001 2010 ${DINA} 45000.00`, 'C 000 1140 45000.00', 'D 000 1900 45000.00', 'C 001 1900 45000.00']
    expect(preview).toEqual(expected)
    expect(journal).toEqual(expected)
  })

  it('pays a staff of three at two branches in one journal', async () => {
    const client = createSimClient()
    actAs(client, 'BACKOFC01')
    const lines = parsePayroll(`${DINA};2.000.000\n${RAKA};2.500.000\n${BIMA};3.000.000`)
    const from = await accountOf(client, TIRTA)
    const credits = await Promise.all(lines.map(async ({ accountNo, amount }) => ({ to: await accountOf(client, accountNo), amount: amount! })))
    const request = await must(client, 'PAYROLL_BATCH', { fromAccountNo: TIRTA, batchName: 'January payroll', lines: lines.map(({ accountNo, amount }) => ({ accountNo, amount: amount! })) })
    expect(request.status).toBe('PENDING_APPROVAL')
    actAs(client, 'BACKOFC02')
    const { reference } = await approve(client, request.approvalId)
    // 2.000.000 + 2.500.000 + 3.000.000 = 7.500.000, and three lines at 1.000 cost 3.000.
    const expected = [
      `D 001 2020 ${TIRTA} 7500000.00`,
      `C 001 2010 ${DINA} 2000000.00`,
      `C 001 2010 ${RAKA} 2500000.00`,
      `C 002 2010 ${BIMA} 3000000.00`,
      `D 001 2020 ${TIRTA} 3000.00`,
      'C 001 4010 3000.00',
      'C 001 1900 3000000.00',
      'D 002 1900 3000000.00',
    ]
    expect(previewed(payrollLines(from, credits, payrollFee(3)))).toEqual(expected)
    expect(await posted(client, reference)).toEqual(expected)
    expect((await accountOf(client, TIRTA)).availableBalance).toBe('21797000.00') // 29.300.000 - 7.503.000
  })

  it('pays cash from a machine and an internal transfer from the app', async () => {
    const client = createSimClient()
    const cash = await compare(client, 'ATM_WITHDRAWAL', EXAMPLES.ATM_WITHDRAWAL[0]!.draft, 'ATM')
    const expected = [`D 001 2010 ${DINA} 500000.00`, 'C 000 1030 500000.00', 'D 000 1900 500000.00', 'C 001 1900 500000.00']
    expect(cash.preview).toEqual(expected)
    expect(cash.journal).toEqual(expected)
    const transfer = await compare(client, 'TRANSFER_INTERNAL', EXAMPLES.TRANSFER_INTERNAL[0]!.draft, 'MOBILE')
    expect(transfer.preview).toEqual([`D 001 2010 ${DINA} 250000.00`, `C 001 2010 ${RAKA} 250000.00`])
    expect(transfer.journal).toEqual(transfer.preview)
  })

  it('credits incoming money, or puts it into suspense', async () => {
    const client = createSimClient()
    const [plain, unknown] = EXAMPLES.INCOMING_CREDIT
    const credited = await compare(client, 'INCOMING_CREDIT', plain!.draft, 'RAIL')
    const expected = ['D 000 1110 750000.00', `C 001 2010 ${DINA} 750000.00`, 'C 000 1900 750000.00', 'D 001 1900 750000.00']
    expect(credited.preview).toEqual(expected)
    expect(credited.journal).toEqual(expected)
    const held = await compare(client, 'INCOMING_CREDIT', unknown!.draft, 'RAIL')
    expect(held.preview).toEqual(['D 000 1110 750000.00', 'C 000 2300 750000.00'])
    expect(held.journal).toEqual(held.preview)
    expect(held.result.result?.suspenseId).toBeTruthy()
  })
})

describe('the rail that suits an amount', () => {
  it.each([
    ['1.00', 'BIFAST'],
    ['250000000.00', 'BIFAST'], // the most BI-FAST takes
    ['250000001.00', 'SKNBI'], // one rupiah more
    ['1000000000.00', 'SKNBI'], // still 27.100 cheaper than RTGS
    ['1000000001.00', 'RTGS'],
    ['999999999999.00', 'RTGS'],
  ])('sends %s over %s', (amount, rail) => expect(suggestedRail(amount)).toBe(rail))

  it('has none for an amount beyond every rail, and keeps a choice of the person', () => {
    expect(suggestedRail('1000000000000.00')).toBeUndefined()
    expect(suggestedRail(undefined)).toBeUndefined()
    const draft = draftOf({ ...abroad, to: '1', amount: '150.000.000' })
    expect([chosenRail(draft), feeFor('EXTERNAL_TRANSFER', draft)]).toEqual(['BIFAST', '2500.00'])
    const chosen = { ...draft, rail: 'RTGS' }
    expect([chosenRail(chosen), feeFor('EXTERNAL_TRANSFER', chosen)]).toEqual(['RTGS', '30000.00'])
  })

  it('refuses a rail that does not take the amount, in the words of the page', () => {
    const problems = checkPayment('EXTERNAL_TRANSFER', draftOf({ ...abroad, to: '1', rail: 'RTGS' }), {})
    expect(problems.find(({ field }) => field === 'rail')?.text.id).toBe('BI-RTGS menerima Rp100.000.001 sampai Rp999.999.999.999. Pilih jumlah atau jalur lain.')
  })
})

describe('checks before anything is sent', () => {
  it('names every empty field of a transfer', () => {
    expect(problemsAt(checkPayment('EXTERNAL_TRANSFER', EMPTY_PAYMENT, {}))).toEqual(['from', 'bank', 'to', 'name', 'amount'])
  })

  it('knows the virtual account of the payer itself', async () => {
    const client = createSimClient()
    const draft = draftOf({ virtual: '88001000000001', from: TIRTA, amount: '1000' })
    expect(problemsAt(checkPayment('VA_PAYMENT', draft, await readParties(client, 'VA_PAYMENT', draft)))).toEqual(['virtual'])
  })

  it('takes at most 10.000.000 for a merchant', async () => {
    const client = createSimClient()
    const at = async (amount: string) => {
      const draft = draftOf({ merchant: 'QR0002', from: DINA, amount })
      return problemsAt(checkPayment('QRIS_PAYMENT', draft, await readParties(client, 'QRIS_PAYMENT', draft)))
    }
    expect([await at('10.000.000'), await at('10.000.001')]).toEqual([[], ['amount']])
  })

  it('leaves limits and funds of an adapter to the bank', async () => {
    const [plain, over] = EXAMPLES.ATM_WITHDRAWAL
    expect(checkRequest('ATM_WITHDRAWAL', plain!.draft)).toEqual([])
    expect(checkRequest('ATM_WITHDRAWAL', over!.draft)).toEqual([])
    expect(problemsAt(checkRequest('INCOMING_CREDIT', EMPTY_PAYMENT))).toEqual(['rail', 'bank', 'name', 'to', 'amount'])
    expect(limitOn('ATM', 'ATM_WITHDRAWAL')).toEqual({ perTransaction: 'Rp2.500.000', daily: 'Rp10.000.000' })
    expect((await send(createSimClient(), 'ATM', 'ATM_WITHDRAWAL', payloadFor('ATM_WITHDRAWAL', over!.draft))).error?.symbol).toBe('LIMIT_TXN_EXCEEDED')
  })
})

describe('payroll lines', () => {
  it('reads semicolons, tabs, commas, quotes, titles and blank lines', () => {
    const text = `\uFEFFaccount;name;amount\r\n001-400-000001;Dina Laras;2.000.000\r\n\r\n${RAKA}\t2500000\n${BIMA},"Santoso, Bima","3.000.000"`
    expect(parsePayroll(text).map(({ no, accountNo, name, amount }) => [no, accountNo, name, amount])).toEqual([
      [2, DINA, 'Dina Laras', '2000000.00'],
      [4, RAKA, '', '2500000.00'],
      [5, BIMA, 'Santoso, Bima', '3000000.00'],
    ])
    expect(totalOf(parsePayroll(text))).toBe('7500000.00')
  })

  it('reads the text of a pasted sheet with one line and no title', () => {
    expect(parsePayroll(`${DINA}`)).toMatchObject([{ no: 1, accountNo: DINA, amount: undefined }])
    expect(parsePayroll('')).toEqual([])
  })

  it('says per line what is wrong and what only looks odd', async () => {
    const client = createSimClient()
    const known = new Map<string, Account>()
    for (const accountNo of [DINA, RAKA, TIRTA, '001400000006']) known.set(accountNo, await accountOf(client, accountNo))
    const find = (accountNo: string): QueryState<Account> => ({ data: known.get(accountNo), failure: undefined, fetching: false })
    const lines = parsePayroll([`${DINA};Dina Laras;1000`, `${RAKA};Somebody Else;1000`, `${DINA};1000`, `${TIRTA};1000`, '001400009999;1000', '001400000006;1000', `${RAKA};0`, ';1000'].join('\n'))
    const seen = checkLines(lines, TIRTA, find).map(({ problem, hint }) => problem?.en ?? (hint ? `hint: ${hint.en}` : 'ready'))
    expect(seen[0]).toBe('ready')
    expect(seen[1]).toBe('hint: Listed as Somebody Else, so check the person.')
    expect(seen[2]).toBe('hint: The same account as in line 1. It would be paid twice.')
    expect(seen.slice(3).every((text) => text !== 'ready' && !text.startsWith('hint'))).toBe(true)
    expect(seen[4]).toBe('No savings or giro account has this number.')
    expect(seen[7]).toBe('The account number is missing.')
  })

  it('explains a line whose two numbers ran together', () => {
    const [line] = checkLines(parsePayroll(`${DINA} 1250000`), TIRTA, () => ({ data: undefined, failure: undefined, fetching: false }))
    expect(line!.problem!.en).toBe('Put a semicolon, a tab or a comma between account and amount.')
  })

  it.each([`${DINA},1.250.000,50`, `${DINA},Dina Laras,1250000,50`, `${DINA};1250000;Dina Laras`, `${DINA},Dina Laras,1,250,000`])('never takes a part of the amount for the amount: %s', (text) => {
    const [line] = checkLines(parsePayroll(text), TIRTA, () => ({ data: undefined, failure: undefined, fetching: false }))
    expect(line!.problem!.en).toBe('Use only account, name and amount, with the amount last. Separate them with a semicolon.')
    expect(line!.amount).toBeUndefined()
  })

  it('charges 1.000 for each line', () => expect([payrollFee(0), payrollFee(3), payrollFee(500)]).toEqual(['0.00', '3000.00', '500000.00']))
})

describe('resolution with a second person', () => {
  it('settles or returns an order in doubt, and never through its maker', async () => {
    const client = createSimClient()
    const from = await accountOf(client, DINA)
    const [settledId, returnedId] = await Promise.all([0, 1].map(async () => (await compare(client, 'EXTERNAL_TRANSFER', draftOf({ ...abroad, to: '1234567888' }))).result.result!.orderId!))
    const orderOf = async (orderId: string) => (await client.read('payments/orders', {})).items.find((order) => order.orderId === orderId)!
    expect((await orderOf(settledId!)).status).toBe('IN_DOUBT')

    actAs(client, 'BACKOFC01')
    const settle = await must(client, 'ORDER_RESOLVE', { orderId: settledId!, outcome: 'SETTLED' })
    const giveBack = await must(client, 'ORDER_RESOLVE', { orderId: returnedId!, outcome: 'REJECTED' })
    actAs(client, 'BACKOFC02')
    await approve(client, settle.approvalId)
    await approve(client, giveBack.approvalId)
    const [settled, returned] = [await orderOf(settledId!), await orderOf(returnedId!)]
    expect([settled.status, returned.status]).toEqual(['SETTLED', 'REJECTED'])
    expect(await posted(client, settled.settlementReference)).toEqual(previewed(settlementLines('BIFAST', '1000000.00')))
    expect(await posted(client, returned.settlementReference)).toEqual(previewed(returnedLines(from, '1000000.00', '2500.00')))
    // The page tells people from the adapter by the maker of the settling journal.
    expect(await client.read('journals/{reference}', { reference: settled.settlementReference! })).toMatchObject({ maker: 'BACKOFC01', checker: 'BACKOFC02' })
  })

  it('takes money out of suspense, to an account or back over the rail', async () => {
    const client = createSimClient()
    const raka = await accountOf(client, RAKA)
    const arrive = async () => (await send(client, 'RAIL', 'INCOMING_CREDIT', payloadFor('INCOMING_CREDIT', EXAMPLES.INCOMING_CREDIT[1]!.draft))).result!.suspenseId!
    const [first, second] = [await arrive(), await arrive()]
    actAs(client, 'BACKOFC01')
    const credit = await must(client, 'SUSPENSE_RESOLVE', { suspenseId: first, action: 'CREDIT_ACCOUNT', accountNo: RAKA })
    const back = await must(client, 'SUSPENSE_RESOLVE', { suspenseId: second, action: 'RETURN' })
    actAs(client, 'FINANCE01')
    const [credited, returned] = [await approve(client, credit.approvalId), await approve(client, back.approvalId)]
    const toAccount = ['D 000 2300 750000.00', `C 001 2010 ${RAKA} 750000.00`, 'C 000 1900 750000.00', 'D 001 1900 750000.00']
    expect(previewed(suspenseLines('BIFAST', raka, '750000.00'))).toEqual(toAccount)
    expect(await posted(client, credited.reference)).toEqual(toAccount)
    expect(previewed(suspenseLines('BIFAST', undefined, '750000.00'))).toEqual(['D 000 2300 750000.00', 'C 000 1110 750000.00'])
    expect(await posted(client, returned.reference)).toEqual(previewed(suspenseLines('BIFAST', undefined, '750000.00')))
  })
})

describe('synthetic adapters', () => {
  beforeEach(() => exchanges().set([]))

  it('send with the service identity, and learn a lost answer from the same key', async () => {
    const client = createSimClient()
    const adapter = recordingAdapter(client.demo!.senderAs(), 'ATM')
    const requestKey = newRequestKey()
    client.demo!.setNetwork('LOSE_REPLY')
    const payload = payloadFor('ATM_WITHDRAWAL', EXAMPLES.ATM_WITHDRAWAL[0]!.draft)
    expect((await adapter.command('ATM_WITHDRAWAL', payload, { requestKey, channel: 'ATM' })).kind).toBe('UNKNOWN')
    expect(exchanges().get()[0]).toMatchObject({ status: 'UNKNOWN', reference: null })
    await repeat(client, exchanges().get()[0]!)
    const [again, first] = exchanges().get()
    expect(again).toMatchObject({ status: 'POSTED', replayed: true, requestKey })
    expect(first).toMatchObject({ status: 'UNKNOWN' })
    expect(await client.read('journals/{reference}', { reference: again!.reference! })).toMatchObject({ maker: 'SVCCHNL', channel: 'ATM', amount: '500000.00' })
    expect((await accountOf(client, DINA)).availableBalance).toBe('12000000.00') // paid out once
    expect(await adapter.storedResult(requestKey)).toMatchObject({ status: 'POSTED' })
    expect(exchanges().get()[1]).toMatchObject({ status: 'POSTED', reference: again!.reference })
  })

  it('are refused on a channel that does not offer the operation, and for a person', async () => {
    const client = createSimClient()
    const payload = payloadFor('ATM_WITHDRAWAL', EXAMPLES.ATM_WITHDRAWAL[0]!.draft)
    expect((await send(client, 'WEB', 'ATM_WITHDRAWAL', payload)).error?.symbol).toBe('VALIDATION_FAILED')
    const outcome = await client.command('ATM_WITHDRAWAL', payload, { requestKey: newRequestKey(), channel: 'ATM' })
    expect(outcome.kind === 'RESULT' && outcome.result.status).toBe('REJECTED')
  })

  it('never wait for an approval, whatever the amount', async () => {
    const client = createSimClient()
    actAs(client, 'TELLER31')
    const result = await send(client, 'WEB', 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: BAHARI, toBank: 'Synthetic Bank', toAccountNo: '1234567890', beneficiaryName: 'Synthetic Beneficiary', amount: '250000000.00' })
    expect(result.status).toBe('POSTED')
  })
})

describe('pages', () => {
  it('sends a transfer from the form to its order', async () => {
    const { user, container } = openApp('/payments/transfer')
    const field = (name: string) => container.querySelector<HTMLInputElement>(`#pay-external-transfer-${name}`)!
    await waitFor(() => expect(field('from')).toBeInTheDocument())
    await user.type(field('from'), DINA)
    await user.keyboard('{Escape}')
    await user.type(field('bank'), 'Synthetic Bank')
    await user.type(field('to'), '1234567890')
    await user.type(field('name'), 'Synthetic Beneficiary')
    await user.type(field('amount'), '1000000')
    expect(screen.getByRole('radio', { name: /BI-FAST/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /RTGS/ })).toBeDisabled()
    expect(await screen.findByText('Rp11.497.500')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Send transfer' }))
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/payments\/orders\//))
    expect((await screen.findAllByText('Settled')).length).toBeGreaterThan(0)
  })

  it('keeps a problem while the person only leaves the field, and clears it with the first correction', async () => {
    const { user, container } = openApp('/payments/qris')
    const amount = () => container.querySelector<HTMLInputElement>('#pay-qris-payment-amount')!
    await waitFor(() => expect(amount()).toBeInTheDocument())
    await user.click(amount())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(amount()).toHaveAttribute('aria-invalid', 'true'))
    await user.click(amount())
    await user.tab()
    expect(amount()).toHaveAttribute('aria-invalid', 'true')
    await user.type(amount(), '4')
    expect(amount()).not.toHaveAttribute('aria-invalid')
  })

  it('tells a role without the permission who can pay', async () => {
    const client = createSimClient()
    actAs(client, 'AUDITOR01')
    openApp('/payments', client)
    const table = await screen.findByRole('table', { name: 'Kinds of payment' })
    expect(within(table).getAllByText('Only teller, head teller or back office')).toHaveLength(4)
    expect(within(table).getByText('Only back office')).toBeInTheDocument()
    expect(within(table).queryByRole('link')).toBeNull()
  })

  it('stops a payroll whose total differs from the letter', async () => {
    const client = createSimClient()
    actAs(client, 'BACKOFC01')
    const { user, container } = openApp('/payments/payroll', client)
    const field = (name: string) => container.querySelector<HTMLInputElement>(`#payroll-${name}`)!
    await waitFor(() => expect(field('from')).toBeInTheDocument())
    await user.type(field('from'), TIRTA)
    await user.keyboard('{Escape}')
    await user.type(field('batch'), 'January payroll')
    await user.type(field('control'), '7.400.000')
    await user.click(field('lines'))
    await user.paste(`${DINA};2.000.000\n${RAKA};2.500.000\n${BIMA};3.000.000`)
    expect(await screen.findByText('3 lines are ready.')).toBeInTheDocument()
    expect(container.querySelector('[data-payroll-total]')).toHaveTextContent('Rp7.500.000')
    field('control').focus()
    await user.keyboard('{Enter}')
    expect((await screen.findAllByText('The letter says Rp7.400.000, the lines add up to Rp7.500.000.')).length).toBeGreaterThan(0)
    // Correcting the lines settles the comparison as well as correcting the total.
    await user.clear(field('lines'))
    await user.click(field('lines'))
    await user.paste(`${DINA};2.000.000\n${RAKA};2.400.000\n${BIMA};3.000.000`)
    expect(field('control')).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText(/The letter says Rp7\.400\.000/)).toBeNull()
  })

  it('shows the maker what still waits for a second person', async () => {
    const client = createSimClient()
    const { approvalId } = await must(client, 'EXTERNAL_TRANSFER', { rail: 'SKNBI', fromAccountNo: BAHARI, toBank: 'Synthetic Bank', toAccountNo: '1234567890', beneficiaryName: 'Synthetic Beneficiary', amount: '60000000.00' })
    openApp('/payments', client)
    expect(await screen.findByRole('heading', { name: 'You have 1 request waiting for approval' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Rp60\.000\.000/ })).toHaveAttribute('href', `#/approvals/${approvalId}`)
  })

  it('says on the receipt that the check found the first posting', async () => {
    const { user, container, client } = openApp('/payments/qris')
    const field = (name: string) => container.querySelector<HTMLInputElement>(`#pay-qris-payment-${name}`)!
    await waitFor(() => expect(field('from')).toBeInTheDocument())
    await user.selectOptions(field('merchant'), await screen.findByRole('option', { name: /Kopi Braga/ }))
    await user.type(field('from'), DINA)
    await user.keyboard('{Escape}')
    await user.type(field('amount'), '75000')
    client.demo!.setNetwork('LOSE_REPLY')
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Post payment' }))
    client.demo!.setNetwork('NORMAL')
    expect(screen.queryByRole('button', { name: 'Retry with same key' })).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Check status' }))
    expect(await screen.findByText(/^Already posted\. This is the original receipt NX/)).toBeInTheDocument()
  })

  it('says in the message line too that a status check found no posting', async () => {
    const { user, container, client } = openApp('/payments/qris')
    const field = (name: string) => container.querySelector<HTMLInputElement>(`#pay-qris-payment-${name}`)!
    await waitFor(() => expect(field('from')).toBeInTheDocument())
    await user.selectOptions(field('merchant'), await screen.findByRole('option', { name: /Kopi Braga/ }))
    await user.type(field('from'), DINA)
    await user.keyboard('{Escape}')
    await user.type(field('amount'), '75000')
    client.demo!.setNetwork('LOSE_REQUEST')
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Post payment' }))
    expect(await screen.findByText('No reply. The request may have posted.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Check status' }))
    expect(await screen.findByText('No posting found for this request yet. Retry with the same key.')).toBeInTheDocument()
    expect(screen.queryByText('No reply. The request may have posted.')).toBeNull()
  })

  it('asks nobody for a second resolution while one waits', async () => {
    const client = createSimClient()
    actAs(client, 'TELLER01')
    const { result } = await compare(client, 'EXTERNAL_TRANSFER', draftOf({ ...abroad, to: '1234567888' }))
    const orderId = result.result!.orderId!
    actAs(client, 'BACKOFC01')
    const { container, unmount } = openApp(`/payments/orders/${orderId}`, client)
    await waitFor(() => expect(container.querySelector('#order-resolve-outcome')).toBeInTheDocument())
    unmount()
    await must(client, 'ORDER_RESOLVE', { orderId, outcome: 'SETTLED' })
    openApp(`/payments/orders/${orderId}`, client)
    expect(await screen.findByRole('group', { name: 'A resolution already waits for approval' })).toHaveTextContent('Requested by Fajar Nugroho.')
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('shows the maker of an order in doubt who else resolves it', async () => {
    const client = createSimClient()
    actAs(client, 'BACKOFC01')
    const { result } = await compare(client, 'EXTERNAL_TRANSFER', draftOf({ ...abroad, to: '1234567888' }))
    openApp(`/payments/orders/${result.result!.orderId}`, client)
    expect(await screen.findByText(/You sent this order, so someone else/)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('explains a payment the role cannot make when its row is tapped on a phone', async () => {
    setWidth(390)
    const { user } = openApp('/payments')
    const kinds = within(await screen.findByRole('list', { name: 'Kinds of payment' }))
    await user.click(kinds.getByRole('button', { name: /^Payroll/ }))
    expect(within(await screen.findByRole('dialog', { name: 'Payroll' })).getByText(/^Only/)).toBeInTheDocument()
    expect(window.location.hash).toBe('#/payments')
    await user.keyboard('{Escape}')
    await user.click(kinds.getByRole('button', { name: /^QRIS/ }))
    expect(window.location.hash).toBe('#/payments/qris')
  })
})
