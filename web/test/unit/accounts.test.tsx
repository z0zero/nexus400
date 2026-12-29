import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { interestOf, interestTax, tierRate } from '@/lib/interest'
import { add, subtract } from '@/lib/money'
import { closingLines, closingOf, concerns, idleCount, payoutProblem, productOf } from '@/pages/accounts/rules'
import { movementsOf, partOf, periodRange, rangeProblem, type Statement } from '@/pages/accounts/statement'
import { errorText } from '@/i18n/errors'
import { obstacleOf } from '@/ui/posting/checks'
import { openApp, setWidth } from '../support/app'
import { closeDays, must } from '../support/history'
import { posted, previewed } from '../support/lines'
import { whole } from '../support/whole'

const TAX = { ratePercent: '20.000000', exemptUpTo: '7500000.00' }
const DINA = '001400000001'
const RAKA = '001400000002'
const SARI = '001400000005'
const GALIH = '001400000006'
const BIMA = '002400000001'
const LARAS = '002400000002'
const LOAN = '001700000001'

const accountOf = (client: BankClient, accountNo: string) => client.read('accounts/{accountNo}', { accountNo })
/** Approves the request of a result as another user. */
async function approve(client: BankClient, approvalId: string | null | undefined, userId: string) {
  client.demo!.actAs(userId)
  return must(client, 'APPROVE', { approvalId: approvalId! })
}

describe('interest', () => {
  // 1,000,000 at 0.5% for 3 days: 1,000,000 x 0.005 x 3 / 365 = 41.095890
  it('counts days over 365 and posts whole rupiah', () => expect(interestOf('1000000.00', '0.500000', 3, 'IDR')).toBe('41.00'))
  // 12,500,000 at 1.5% for 1 day: 513.698630
  it('rounds half up', () => expect(interestOf('12500000.00', '1.500000', 1, 'IDR')).toBe('514.00'))
  // 1,000.00 at 0.25% for 3 days: 0.020548
  it('posts cents of a foreign currency', () => expect(interestOf('1000.00', '0.250000', 3, 'USD')).toBe('0.02'))
  it('exempts the interest of a balance up to 7,500,000 rupiah, not above', () => {
    expect(interestTax('1000.00', '7500000.00', 'IDR', TAX)).toBe('0.00')
    expect(interestTax('1000.00', '7500001.00', 'IDR', TAX)).toBe('200.00')
    expect(interestTax('0.10', '100.00', 'USD', TAX)).toBe('0.02')
  })
  it('uses the highest tier the balance reaches', () => {
    const tiers = productOf('SAV-REG')!.rateTiers
    expect([tierRate(tiers, '9999999.99'), tierRate(tiers, '10000000.00'), tierRate(tiers, '100000000.00')]).toEqual(['0.500000', '1.500000', '2.250000'])
  })
})

describe('what an account allows', () => {
  it('names the obstacle the bank checks first', () => {
    expect(obstacleOf({ status: 'DORMANT', restriction: 'DEBIT' }, 'DEBIT')).toBe('RESTRICTED')
    expect(obstacleOf({ status: 'ACTIVE', restriction: 'CREDIT' }, 'DEBIT')).toBeUndefined()
    expect(obstacleOf({ status: 'INACTIVE', restriction: 'NONE' }, 'CREDIT')).toBeUndefined()
    expect(obstacleOf({ status: 'DORMANT', restriction: 'NONE' }, 'CREDIT')).toBe('DORMANT')
    expect(obstacleOf({ status: 'CLOSED', restriction: 'ALL' }, 'CREDIT')).toBe('CLOSED')
  })
  it('finds the requests of an account in either spelling of the summary', () => {
    expect(concerns('Set restriction DEBIT on 001-400-000001', [DINA])).toBe(true)
    expect(concerns('Close 001400000001, payout IDR 5.00', [DINA])).toBe(true)
    expect(concerns('Release hold HD12', [DINA, 'HD1'])).toBe(false)
  })
})

describe('inactivity', () => {
  it('counts the day of the last transaction as day 1 and moves a change to a business day', () => {
    // 30 Jan 2026 + 360 days = 25 Jan 2027, a Monday. + 1,800 days = 4 Jan 2031, a Saturday, so Monday 6 Jan.
    expect(idleCount({ productCode: 'SAV-REG', lastCustomerTxnOn: '2026-01-30', openedOn: '2024-03-01', status: 'ACTIVE' }, '2026-01-30')).toMatchObject({ day: 1, inactiveOn: '2027-01-25', dormantOn: '2031-01-06' })
  })
  it('announces the change for the end of day that makes it', async () => {
    const client = createSimClient()
    const before = await accountOf(client, LARAS)
    // Last used on 3 Feb 2025. 30 Jan 2026 is day 362 and the seed has not marked it yet.
    expect(idleCount(before, '2026-01-30')).toMatchObject({ day: 362, inactiveOn: '2026-01-30' })
    expect(before.status).toBe('ACTIVE')
    await closeDays(client, 1)
    const after = await accountOf(client, LARAS)
    expect(after.status).toBe('INACTIVE')
    // 3 Feb 2025 + 360 days = 29 Jan 2026
    expect(idleCount(after, '2026-02-02')).toMatchObject({ day: 365, inactiveOn: '2026-01-29' })
  })
})

describe('closing', () => {
  it.each([
    ['in one branch, interest exempt from tax', SARI, RAKA, 'CSR01', 'BRMGR01'],
    ['between branches, interest taxed', BIMA, SARI, 'CSR21', 'BRMGR21'],
  ])('previews the journal the bank posts: %s', async (_, from, to, maker, checker) => {
    const client = createSimClient()
    await closeDays(client, 2)
    const [account, payout] = [await accountOf(client, from), await accountOf(client, to)]
    const closing = closingOf(account, TAX)
    client.demo!.actAs(maker)
    const { approvalId } = await must(client, 'ACCOUNT_CLOSE', { accountNo: from, payoutAccountNo: to, reason: 'Moves abroad' })
    const { reference } = await approve(client, approvalId, checker)
    expect(previewed(closingLines(account, payout, closing))).toEqual(await posted(client, reference!))
    expect((await accountOf(client, from)).ledgerBalance).toBe('0.00')
  })

  it('pays balance plus interest minus tax', () => {
    // 20% of 2,466 is 493.2
    expect(closingOf({ ledgerBalance: '15000000.00', accruedPosted: '2466.00', currency: 'IDR' }, TAX)).toEqual({ interest: '2466.00', tax: '493.00', payout: '15001973.00' })
  })

  it('refuses a payout account the bank would refuse', async () => {
    const client = createSimClient()
    const [from, to] = [await accountOf(client, DINA), await accountOf(client, RAKA)]
    expect(payoutProblem(from, RAKA, to)).toBeUndefined()
    expect(payoutProblem(from, DINA, from)?.en).toBe('Choose an account other than the one that closes.')
    expect(payoutProblem(from, RAKA, { ...to, currency: 'USD' })).toEqual(errorText('CURRENCY_MISMATCH'))
    expect(payoutProblem(from, RAKA, { ...to, restriction: 'ALL' })).toEqual(errorText('ACCOUNT_RESTRICTED'))
  })
})

describe('statement', () => {
  const today = '2026-01-30'
  it('checks the range as the contract does', () => {
    expect(rangeProblem({ from: '2025-01-30', to: today }, today)).toBeUndefined() // 366 days
    expect(rangeProblem({ from: '2025-01-29', to: today }, today)).toBe('LENGTH')
    expect(rangeProblem({ from: '2026-01-30', to: '2026-01-29' }, today)).toBe('ORDER')
    expect(rangeProblem({ from: '2026-01-01', to: '2026-01-31' }, today)).toBe('FUTURE')
    expect(rangeProblem({ from: '', to: today }, today)).toBe('FORMAT')
  })
  it('counts periods from the business date', () => {
    expect(periodRange('MONTH', today)).toEqual({ from: '2026-01-01', to: today })
    expect(periodRange('LAST_MONTH', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(periodRange('QUARTER', today)).toEqual({ from: '2025-11-02', to: today })
  })
})

describe('movements of a balance', () => {
  it('adds up to the closing balance of every account, loans included', async () => {
    const client = createSimClient()
    await closeDays(client, 2)
    const { items } = await client.read('accounts', { size: 200 })
    expect(new Set(items.map(({ kind }) => kind))).toEqual(new Set(['SAVINGS', 'GIRO', 'TERM_DEPOSIT', 'LOAN']))
    for (const { accountNo, ledgerBalance } of items) {
      const statement = await client.read('accounts/{accountNo}/statement', { accountNo, from: '2026-01-01', to: '2026-02-03' })
      const sum = movementsOf(statement).reduce((total, { value, sign }) => (sign === '\u2212' ? subtract(total, value) : add(total, value)), '0.00')
      expect([accountNo, sum]).toEqual([accountNo, statement.closing])
      expect(statement.closing).toBe(ledgerBalance)
    }
  })
  it('puts what raises a balance first: credits of a deposit account, debits of a loan', () => {
    const period = { opening: '0.00', totals: { debitAmount: '12000000.00', creditAmount: '946185.00', debitCount: 1, creditCount: 1 } }
    expect(movementsOf({ ...period, productCode: 'SAV-REG' }).map(({ label, sign }) => `${sign ?? ''}${label}`)).toEqual(['opening', '+credits', '\u2212debits'])
    expect(movementsOf({ ...period, productCode: 'LN-ANN' }).map(({ label, sign }) => `${sign ?? ''}${label}`)).toEqual(['opening', '+debits', '\u2212credits'])
  })
})

describe('parts of an interest journal', () => {
  const RANGE = { from: '2026-01-01', to: '2026-02-02' }
  const taxOf = async (client: BankClient) => {
    const { items } = await client.read('accounts', { size: 200 })
    const named: string[] = []
    const withheld: string[] = []
    for (const { accountNo } of items) {
      const statement = await client.read('accounts/{accountNo}/statement', { accountNo, ...RANGE })
      for (const line of statement.lines) {
        if (partOf(statement, line) !== 'tax') continue
        named.push(`${line.reference} ${line.amount}`)
        const { lines } = await client.read('journals/{reference}', { reference: line.reference })
        withheld.push(...lines.filter(({ gl, drCr }) => gl === '2200' && drCr === 'C').map(({ amount }) => `${line.reference} ${amount}`))
      }
    }
    return { named, withheld }
  }
  const parts = async (client: BankClient, accountNo: string, txnCode: string) => {
    const statement = await client.read('accounts/{accountNo}/statement', { accountNo, ...RANGE })
    return statement.lines.filter((line) => line.txnCode === txnCode).map((line) => `${line.drCr} ${line.amount} ${partOf(statement, line)}`)
  }

  it.each([
    ['PAYOUT', ['C 27603.00 interest', 'D 5521.00 tax', 'C 10000000.00 principal'], ['D 10000000.00 principal']],
    ['ROLLOVER_PRINCIPAL', ['C 27603.00 interest', 'D 5521.00 tax'], []],
    ['ROLLOVER_ALL', [], ['C 27603.00 interest', 'D 5521.00 tax']],
  ] as const)('names the tax the bank withheld when a deposit matures with %s', async (instruction, linked, deposit) => {
    const client = createSimClient()
    client.demo!.actAs('CSR01')
    if (instruction !== 'ROLLOVER_PRINCIPAL') await must(client, 'TD_INSTRUCTION', { accountNo: '001500000001', instruction })
    client.demo!.actAs('TELLER01')
    await closeDays(client, 1)
    expect(await parts(client, DINA, 'TDM')).toEqual(linked)
    expect(await parts(client, '001500000001', 'TDM')).toEqual(deposit)
    const { named, withheld } = await taxOf(client)
    expect(named.length).toBeGreaterThan(1)
    expect(named).toEqual(withheld)
  })

  it('names the fee under a payment, which has the type of the payment', async () => {
    const client = createSimClient()
    client.demo!.actAs('TELLER01')
    await must(client, 'BILL_PAYMENT', { fromAccountNo: DINA, billerCode: 'PWR01', billReference: 'SYN-2026-01', amount: '350000.00' })
    await must(client, 'EXTERNAL_TRANSFER', { fromAccountNo: DINA, rail: 'BIFAST', toBank: 'BANK-A', toAccountNo: '123456789012', beneficiaryName: 'Rina', amount: '100000.00' })
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '100000.00' })
    expect(await parts(client, DINA, 'BIL')).toEqual(['D 350000.00 undefined', 'D 2500.00 fee'])
    expect(await parts(client, DINA, 'EXO')).toEqual(['D 100000.00 undefined', 'D 2500.00 fee'])
    expect((await parts(client, DINA, 'TRF')).filter((part) => part.endsWith('fee'))).toEqual([])
  })

  it('tells tax from payout when an account closes', () => {
    const line = (lineNo: number, drCr: 'D' | 'C') => ({ reference: 'NX1', lineNo, drCr, txnCode: 'CLS' }) as Statement['lines'][number]
    const lines = [line(2, 'C'), line(3, 'D'), line(5, 'D')]
    expect(lines.map((entry) => partOf({ lines }, entry))).toEqual(['interest', 'tax', undefined])
    const untaxed = [line(2, 'C'), line(3, 'D')]
    expect(untaxed.map((entry) => partOf({ lines: untaxed }, entry))).toEqual(['interest', undefined])
    expect(partOf({ lines: [line(4, 'C')] }, line(4, 'C'))).toBeUndefined()
  })
})

describe('account pages', () => {
  let client: BankClient
  beforeEach(() => {
    client = createSimClient()
    client.demo!.actAs('CSR01')
  })
  const section = async (title: string) => within(await screen.findByRole('region', { name: title }))
  const openDialog = async (user: ReturnType<typeof openApp>['user'], region: string, button: string) => {
    await user.click((await section(region)).getByRole('button', { name: button }))
    return within(await screen.findByRole('dialog'))
  }

  it('shows what a restriction blocks', async () => {
    openApp('/accounts/001400000007', client)
    const rules = await section('Postings')
    expect(rules.getByRole('row', { name: /Withdrawals.*Blocked.*Restriction: Debits blocked/ })).toBeInTheDocument()
    expect(rules.getByRole('row', { name: /Deposits.*Allowed/ })).toBeInTheDocument()
  })

  it('opens the only match on Enter, also before the list shows it', async () => {
    const { user } = openApp('/accounts?query=dina', client)
    const box = await screen.findByRole('searchbox', { name: /Account number/ })
    await screen.findByText('3 accounts')
    await user.clear(box)
    await user.type(box, 'bima{Enter}')
    // Bima has two accounts, so the list stays.
    expect(await screen.findByText('2 accounts')).toBeInTheDocument()
    await user.clear(box)
    await user.type(box, 'sari wulan{Enter}')
    await vi.waitFor(() => expect(window.location.hash).toBe(`#/accounts/${SARI}`))
  })

  it('empties the search box when the menu opens the list afresh', async () => {
    const { user } = openApp('/accounts', client)
    const box = await screen.findByRole('searchbox', { name: /Account number/ })
    await user.type(box, 'dina ')
    expect(box).toHaveValue('dina ')
    expect(await screen.findByText('3 accounts')).toBeInTheDocument()
    window.location.hash = '/accounts'
    await vi.waitFor(() => expect(box).toHaveValue(''))
    expect(await screen.findByText('17 accounts')).toBeInTheDocument()
  })

  it('does not date an inactivity that a credit has overtaken', async () => {
    client.demo!.actAs('TELLER01')
    await closeDays(client, 1)
    client.demo!.actAs('CSR21')
    const before = openApp(`/accounts/${LARAS}`, client)
    // 3 Feb 2025 + 360 days = 29 Jan 2026
    expect((await (await section('Inactivity')).findByText('Limit of 360 days passed')).nextSibling).toHaveTextContent('29 Jan 2026')
    before.unmount()
    client.demo!.actAs('TELLER21')
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: BIMA, toAccountNo: LARAS, amount: '100000.00' })
    client.demo!.actAs('CSR21')
    openApp(`/accounts/${LARAS}`, client)
    const idle = await section('Inactivity')
    expect(idle.getByText('Day count today').nextSibling).toHaveTextContent('1')
    expect(within(idle.getByRole('list', { name: 'Days until the status changes' })).getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['Last useDay 1', 'Dormant from7 Jan 2031'])
    expect(await screen.findByText('Debits are blocked, so nothing can leave now')).toBeInTheDocument()
  })

  it('signs the entries of a loan by what they do to the debt', async () => {
    setWidth(390)
    client.demo!.actAs('TELLER01')
    // The first instalment is due on Monday 2 February and collected at its end of day.
    await closeDays(client, 2)
    openApp(`/accounts/${LOAN}/statement`, client)
    expect(await screen.findByText('\u2212946.185')).toBeInTheDocument()
  })

  it('places a hold and shows the lower available balance', async () => {
    const { user } = openApp(`/accounts/${DINA}`, client)
    const dialog = await openDialog(user, 'Holds', 'Place hold')
    await user.type(dialog.getByLabelText('Amount, IDR'), '2500000')
    await user.click(dialog.getByRole('button', { name: 'Place hold' }))
    expect(dialog.getByText('Enter a reason.')).toBeInTheDocument()
    await user.type(dialog.getByLabelText('Reason'), 'Court order 12')
    // 12,500,000 - 2,500,000
    expect(dialog.getByText('10.000.000')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Place hold' }))
    expect(await screen.findByText('Hold HD1 is active. Its release needs a second person.')).toBeInTheDocument()
    expect((await accountOf(client, DINA)).availableBalance).toBe('10000000.00')
  })

  it('refuses a hold above the available balance before it is sent', async () => {
    const { user } = openApp(`/accounts/${SARI}`, client)
    const dialog = await openDialog(user, 'Holds', 'Place hold')
    await user.type(dialog.getByLabelText('Amount, IDR'), '1000001')
    await user.type(dialog.getByLabelText('Reason'), 'Too much')
    await user.click(dialog.getByRole('button', { name: 'Place hold' }))
    expect(dialog.getByText(/^Only .*1\.000\.000.* is available/)).toBeInTheDocument()
    expect((await client.read('accounts/{accountNo}/holds', { accountNo: SARI })).items).toHaveLength(0)
  })

  it('sends a restriction for approval and lists the request on the account', async () => {
    const { user } = openApp(`/accounts/${DINA}`, client)
    const dialog = await openDialog(user, 'Postings', 'Change restriction')
    await user.type(dialog.getByLabelText('Reason'), 'Lost card')
    await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
    await vi.waitFor(() => expect(window.location.hash).toBe('#/approvals/AP1'))
    window.location.hash = `/accounts/${DINA}`
    expect((await section('Open requests')).getByRole('link', { name: 'AP1' })).toBeInTheDocument()
    expect((await accountOf(client, DINA)).restriction).toBe('NONE')
  })

  it('points to the request that already asks for the release of a hold', async () => {
    const { result } = await must(client, 'HOLD_PLACE', { accountNo: DINA, amount: '500000.00', reason: 'Court order 12' })
    await must(client, 'HOLD_RELEASE', { holdId: result!.holdId! })
    await must(client, 'HOLD_PLACE', { accountNo: DINA, amount: '1000.00', reason: 'Another one' })
    const { user } = openApp(`/accounts/${DINA}`, client)
    const first = await openDialog(user, 'Holds', 'Release, HD1')
    expect(await first.findByText(/^A request of this kind already waits for approval/)).toContainElement(first.getByRole('link', { name: 'AP1' }))
    await user.keyboard('{Escape}')
    const second = await openDialog(user, 'Holds', 'Release, HD2')
    expect(second.queryByText(/already waits/)).not.toBeInTheDocument()
  })

  it('lists what must be settled before an account can close, and offers nothing to send', async () => {
    const { user } = openApp(`/accounts/${DINA}`, client)
    const dialog = await openDialog(user, 'Details', 'Close account')
    expect(await dialog.findByRole('link', { name: 'Pay out or break term deposit 001-500-000001' })).toHaveAttribute('href', '#/deposits/001500000001')
    expect(dialog.queryByRole('button', { name: 'Send for approval' })).not.toBeInTheDocument()
  })

  it('keeps one request key when the reply to a closing is lost', async () => {
    client.demo!.setNetwork('LOSE_REPLY')
    const { user } = openApp(`/accounts/${SARI}`, client)
    const dialog = await openDialog(user, 'Details', 'Close account')
    await user.type(await dialog.findByRole('combobox', { name: 'Pay out to' }), RAKA)
    await user.type(dialog.getByLabelText('Reason'), 'Moves abroad')
    await user.click(await dialog.findByRole('button', { name: 'Send for approval' }))
    expect(await dialog.findByText('No reply from the server')).toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: 'Send for approval' })).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Check status' }))
    await vi.waitFor(() => expect(window.location.hash).toBe('#/approvals/AP1'))
    client.demo!.actAs('BRMGR01')
    expect((await client.read('approvals', {})).items).toHaveLength(1)
  })

  it('offers a reactivation on a dormant account and says what is blocked', async () => {
    const { user } = openApp(`/accounts/${GALIH}`, client)
    expect(await screen.findByText('No customer posting is possible. The reason is under Postings.')).toBeInTheDocument()
    const dialog = await openDialog(user, 'Inactivity', 'Reactivate')
    await user.type(dialog.getByLabelText('Reason'), 'Identified at the counter')
    await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
    await vi.waitFor(() => expect(window.location.hash).toBe('#/approvals/AP1'))
    await approve(client, 'AP1', 'HEADTLR01')
    expect((await accountOf(client, GALIH)).status).toBe('ACTIVE')
  })

  it('opens an account and proves it with the new number', async () => {
    const { user } = openApp('/accounts/open?cif=0010000002', client)
    expect(await screen.findAllByText(/Raka Putra/)).not.toHaveLength(0)
    await user.selectOptions(screen.getByLabelText('Product'), 'SAV-FCY')
    expect(screen.getByLabelText('Currency')).toHaveValue('USD')
    await user.selectOptions(screen.getByLabelText('Currency'), 'EUR')
    await user.click(screen.getByRole('button', { name: /Review account/ }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Open this account' })).getByRole('button', { name: 'Open account' }))
    expect(await screen.findByText(whole('Account 001-420-000004 is open. Its balance is zero until the first deposit.'))).toBeInTheDocument()
    expect(await accountOf(client, '001420000004')).toMatchObject({ cifNo: '0010000002', currency: 'EUR', ledgerBalance: '0.00' })
  })

  it('refuses an inactive customer on the field', async () => {
    client.demo!.actAs('CSR21')
    const { user } = openApp('/accounts/open?cif=0020000003', client)
    await screen.findAllByText(/Hasan Basri/)
    await user.click(screen.getByRole('button', { name: /Review account/ }))
    await vi.waitFor(() => expect(screen.getByRole('combobox', { name: 'Customer' })).toHaveFocus())
    expect(screen.getByRole('combobox', { name: 'Customer' })).toHaveAccessibleDescription(/The customer file is not active/)
  })

  it('tells a teller who can serve the account, and another branch why it cannot', async () => {
    client.demo!.actAs('TELLER01')
    const teller = openApp(`/accounts/${DINA}`, client)
    expect((await section('Account services')).getByText(/by: customer service/, { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Place hold' })).not.toBeInTheDocument()
    teller.unmount()
    client.demo!.actAs('CSR21')
    openApp(`/accounts/${DINA}`, client)
    expect((await section('Account services')).getByText(/Bandung.*Jakarta/, { selector: 'p' })).toBeInTheDocument()
  })
})
