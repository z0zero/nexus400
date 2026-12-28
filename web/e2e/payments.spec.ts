import type { Page } from '@playwright/test'
import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { payments } from '../src/i18n/payments.id'
import { posting } from '../src/i18n/posting.id'
import { expect, test, type Bank } from './support'

// Several people and many inspected states in one story, so it needs more than the usual minute on a busy machine.
test.slow()

const TRANSFER = 'pay-external-transfer'
const field = (page: Page, form: string, name: string) => page.locator(`#${form}-${name}`)

/** Types an account number and leaves the field, which closes its list. */
async function account(page: Page, form: string, name: string, accountNo: string): Promise<void> {
  await field(page, form, name).fill(accountNo)
  await field(page, form, name).blur()
}

async function fillTransfer(page: Page, { to, amount }: { to: string; amount: string }): Promise<void> {
  await account(page, TRANSFER, 'from', '001-400-000001')
  await field(page, TRANSFER, 'bank').fill('Synthetic Bank')
  await field(page, TRANSFER, 'to').fill(to)
  await field(page, TRANSFER, 'name').fill('Synthetic Beneficiary')
  await field(page, TRANSFER, 'amount').fill(amount)
}

const rowOf = (page: Page, bank: Bank, name: RegExp) => page.getByRole(bank.narrow ? 'button' : 'row', { name }).first()

test('a transfer to another bank arrives, comes back, or stays in doubt until two people resolve it', async ({ page, bank, say }) => {
  const dialog = page.getByRole('dialog')
  const approve = page.getByRole('button', { name: say(approvals, 'approve') })

  await test.step('the ways to pay, and a rail that suits the amount', async () => {
    await bank.open('/')
    await bank.choose(say(nav, 'payments'))
    await bank.inspect('payments')
    await bank.functionKey('F6')
    await expect(page.getByRole('heading', { level: 1, name: say(payments, 'EXTERNAL_TRANSFER.title') })).toBeVisible()
    await bank.inspect('transfer-empty')
    await field(page, TRANSFER, 'amount').press('Enter')
    await expect(page.locator('input[aria-invalid=true]:not([type=radio])')).toHaveCount(5)
    await expect(bank.message()).toContainText(say(common, 'problem.count', { count: 5 }))
    await bank.inspect('transfer-problems')
    await fillTransfer(page, { to: '1234567890', amount: '100000001' })
    await expect(page.getByRole('radio', { name: /BI-RTGS/ })).toBeEnabled()
    await expect(page.getByRole('radio', { name: /BI-FAST/ })).toBeChecked()
    await field(page, TRANSFER, 'amount').fill('1.000.000')
    await expect(page.getByRole('radio', { name: /BI-RTGS/ })).toBeDisabled()
    await bank.inspect('transfer-filled')
  })

  await test.step('review and settlement', async () => {
    await field(page, TRANSFER, 'amount').press('Enter')
    await expect(dialog.getByRole('heading', { name: say(payments, 'EXTERNAL_TRANSFER.review.title') })).toBeFocused()
    await bank.inspect('transfer-review')
    await dialog.getByRole('button', { name: say(payments, 'EXTERNAL_TRANSFER.post') }).click()
    await expect(page.locator('[data-order-status=SETTLED]')).toBeVisible()
    await bank.settled()
    await bank.inspect('order-settled')
  })

  await test.step('one that is rejected and one that gets no answer', async () => {
    for (const [to, status] of [
      ['1234567999', 'REJECTED'],
      ['1234567888', 'IN_DOUBT'],
    ] as const) {
      await bank.open('/payments/transfer')
      await fillTransfer(page, { to, amount: '1.000.000' })
      await field(page, TRANSFER, 'amount').press('Enter')
      await dialog.getByRole('button', { name: say(payments, 'EXTERNAL_TRANSFER.post') }).click()
      await expect(page.locator(`[data-order-status=${status}]`)).toBeVisible()
      await bank.settled()
      await bank.inspect(`order-${status.toLowerCase().replace('_', '-')}`)
    }
  })

  await test.step('the back office finds the order and enters the outcome', async () => {
    await bank.actAs('BACKOFC01')
    await bank.open('/payments')
    await bank.inspect('payments-attention')
    await bank.functionKey('F8')
    await expect(page.getByRole('heading', { level: 1, name: say(payments, 'orders') })).toBeVisible()
    await bank.settled()
    await bank.inspect('orders')
    await rowOf(page, bank, new RegExp(say(common, 'status.IN_DOUBT'))).click()
    await expect(page.getByRole('radio')).toHaveCount(2)
    await bank.settled()
    await page.getByRole('radio', { name: new RegExp(say(payments, 'resolve.REJECTED')) }).check()
    await expect(page.getByText('Rp1.002.500').first()).toBeVisible()
    await bank.inspect('order-resolve')
    await page.keyboard.press('Enter')
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
  })

  await test.step('a second person approves, and the money is back', async () => {
    await bank.actAs('BACKOFC02')
    await bank.settled()
    await expect(approve).toBeVisible()
    await bank.inspect('order-decide')
    await approve.click()
    await expect(approve).toHaveCount(0)
    await bank.open('/payments/orders')
    await rowOf(page, bank, new RegExp(`Synthetic Beneficiary.*${say(common, 'status.REJECTED')}`)).click()
    await expect(page.getByText(say(payments, 'course.resolved.REJECTED'))).toBeVisible()
    await bank.settled()
    await bank.inspect('order-resolved')
  })
})

test('bills, invoices, merchants and a payroll', async ({ page, bank, say }) => {
  const dialog = page.getByRole('dialog')

  await test.step('a bill with its fee', async () => {
    await bank.open('/payments/bill')
    await field(page, 'pay-bill-payment', 'biller').selectOption('PWR01')
    await field(page, 'pay-bill-payment', 'reference').fill('SYN-2026-01')
    await account(page, 'pay-bill-payment', 'from', '001-400-000001')
    await field(page, 'pay-bill-payment', 'amount').fill('350000')
    await bank.inspect('bill')
    await page.keyboard.press('Enter')
    await dialog.getByRole('button', { name: say(payments, 'BILL_PAYMENT.post') }).click()
    await expect(page).toHaveURL(/#\/payments\/receipt\/NX40019$/)
    await expect(page.locator('[data-balance="001400000001"]')).toHaveText('Rp12.147.500') // 12.500.000 - 350.000 - 2.500
    await bank.settled()
    await bank.inspect('bill-receipt')
  })

  await test.step('an invoice with a virtual account number', async () => {
    await bank.open('/payments/virtual-account')
    await field(page, 'pay-va-payment', 'virtual').fill('88001')
    await expect(page.getByRole('option')).toHaveCount(1)
    await bank.inspect('virtual-account-list')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(field(page, 'pay-va-payment', 'virtual')).toHaveValue('88001000000001')
    await account(page, 'pay-va-payment', 'from', '001-400-000001')
    await field(page, 'pay-va-payment', 'amount').fill('1.000.000')
    await bank.inspect('virtual-account')
  })

  await test.step('a merchant code', async () => {
    await bank.open('/payments/qris')
    await field(page, 'pay-qris-payment', 'merchant').selectOption('QR0001')
    await account(page, 'pay-qris-payment', 'from', '001-400-000001')
    await field(page, 'pay-qris-payment', 'amount').fill('45.000')
    await bank.inspect('qris')
  })

  await test.step('a payroll file with mistakes, corrected and sent for approval', async () => {
    await bank.actAs('BACKOFC01')
    await bank.open('/payments/payroll')
    await bank.inspect('payroll-empty')
    await account(page, 'payroll', 'from', '001-410-000001')
    await field(page, 'payroll', 'batch').fill('January payroll')
    await field(page, 'payroll', 'control').fill('7.500.000')
    const csv = 'account;name;amount\n001400000001;Dina Laras;2.000.000\n001400000002;Raka P.;2.500.000\n001400009999;Bima Santoso;3.000.000\n'
    await page.locator('input[type=file]').setInputFiles({ name: 'january.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(page.getByText(say(payments, 'lines.wrong', { count: '1', total: '3' }))).toBeVisible()
    await bank.inspect('payroll-wrong-line')
    await field(page, 'payroll', 'lines').fill(csv.replace('001400009999', '002400000001'))
    await expect(page.getByText(say(payments, 'lines.good', { count: '3' }))).toBeVisible()
    await bank.inspect('payroll-ready')
    await field(page, 'payroll', 'control').press('Enter')
    await expect(dialog.getByRole('heading', { name: say(payments, 'payroll.review.title') })).toBeFocused()
    await bank.inspect('payroll-review')
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
    await bank.actAs('BRMGR01')
    await bank.settled()
    await bank.inspect('payroll-decide')
    await page.getByRole('button', { name: say(approvals, 'approve') }).click()
    await expect(page.getByRole('button', { name: say(approvals, 'approve') })).toHaveCount(0)
    await bank.open('/payments/receipt/NX40020')
    await expect(page.locator('[data-balance="001410000001"]')).toHaveText('Rp21.797.000') // 29.300.000 - 7.500.000 - 3.000
    await bank.inspect('payroll-receipt')
  })
})

test('a visitor speaks for the adapters, and suspense finds its owner', async ({ page, bank, say }) => {
  const dialog = page.getByRole('dialog')
  const example = (name: 'plain' | 'limit' | 'suspense') => page.getByRole('button', { name: say(payments, `example.${name}`) })
  const send = async () => {
    await field(page, 'channel', 'amount').press('Enter')
    await dialog.getByRole('button', { name: say(payments, 'channels.send') }).click()
    await expect(dialog).toHaveCount(0)
  }

  await test.step('cash from a machine, and the limit', async () => {
    await bank.open('/payments/channels')
    await expect(page.getByText(say(payments, 'channels.synthetic'))).toBeVisible()
    await bank.inspect('channels')
    await example('plain').click()
    await field(page, 'channel', 'amount').press('Enter')
    await bank.inspect('channels-review')
    await dialog.getByRole('button', { name: say(payments, 'channels.send') }).click()
    await expect(bank.message()).toHaveText(say(payments, 'answer.POSTED'))
    await page.getByRole('button', { name: say(payments, 'answer.again') }).first().click()
    await expect(page.getByText(say(payments, 'answer.replayed')).first()).toBeVisible()
    await example('limit').click()
    await send()
    await bank.inspect('channels-limit')
  })

  await test.step('money for an unknown account', async () => {
    await bank.open('/payments/channels?channel=RAIL')
    await example('plain').click()
    await send()
    await example('suspense').click()
    await expect(page.getByText(new RegExp(say(payments, 'to.suspense')))).toBeVisible()
    await send()
    await expect(page.getByText(say(payments, 'answer.suspense')).first()).toBeVisible()
    await page.locator('#channel-answers').scrollIntoViewIfNeeded()
    await bank.inspect('channels-answers')
  })

  await test.step('a teller cannot see suspense, the back office resolves it', async () => {
    await bank.open('/payments/incoming')
    // The page itself is open to a teller, who reads the credits below, so only the section says who sees more.
    await expect(page.getByText(new RegExp(say(payments, 'suspense.closed', { roles: '.+' }))).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toHaveCount(0)
    await bank.inspect('incoming-denied')
    await bank.actAs('BACKOFC01')
    await bank.settled()
    // The journal says it in English. The list shows the sender and the rail, so nothing is left to translate.
    await expect(page.getByText('Synthetic Bank Synthetic Sender', { exact: true })).toBeVisible()
    await expect(page.getByText(/BI-FAST from/)).toHaveCount(0)
    await bank.inspect('incoming')
    await rowOf(page, bank, /Synthetic Sender/).click()
    await page.getByRole('radio', { name: new RegExp(say(payments, 'suspense.CREDIT_ACCOUNT')) }).check()
    await account(page, 'suspense-resolve', 'account', '001-400-000002')
    await expect(page.getByText('Raka Putra').first()).toBeVisible()
    await bank.inspect('suspense-resolve')
    await field(page, 'suspense-resolve', 'account').press('Enter')
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
    await bank.actAs('FINANCE01')
    await bank.settled()
    await bank.inspect('suspense-decide')
    await page.getByRole('button', { name: say(approvals, 'approve') }).click()
    await bank.open('/payments/incoming')
    await expect(page.getByText(say(payments, 'suspense.none'), { exact: true })).toBeVisible()
    await bank.inspect('incoming-clear')
  })
})

test('large amounts and long Indonesian words fit a width of 320 pixels', async ({ page, bank }, { project }) => {
  test.skip(project.name !== 'phone', 'the width is set here, so once is enough')
  await page.setViewportSize({ width: 320, height: 800 })
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await bank.open('/payments/transfer')
  await fillTransfer(page, { to: '1234567890', amount: '100.000.001' })
  await expect(page.getByRole('rowheader', { name: /GL 2310/ })).toBeVisible()
  await fits()
  await bank.inspect('transfer-320')
  for (const amount of ['1.000.000.000', '999.999.999.999'])
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await field(page, TRANSFER, 'amount').fill(amount)
      await expect(page.getByRole('cell', { name: amount, exact: true }).first()).toBeVisible()
      await fits()
    }
  await bank.inspect('transfer-largest')
  await page.setViewportSize({ width: 320, height: 800 })
  await bank.open('/till/close')
  await page.locator('#till-close-pieces-100000').fill('999')
  await fits()
  await bank.inspect('close-320')
  await bank.open('/till/deposit')
  await fits()
  await bank.open('/payments')
  await fits()
  await bank.inspect('payments-320')
})
