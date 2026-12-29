import type { Locator } from '@playwright/test'
import { accounts } from '../src/i18n/accounts.id'
import { admin } from '../src/i18n/admin.id'
import { batch } from '../src/i18n/batch.id'
import { common } from '../src/i18n/common.id'
import { names } from '../src/i18n/names.id'
import { risk } from '../src/i18n/risk.id'
import { till } from '../src/i18n/till.id'
import { transfer } from '../src/i18n/transfer.id'
import { closeTill, openAfter } from './history'
import { expect, test } from './support'

test('an end of day without a reply is found again by its key', async ({ page, bank, say }) => {
  const start = say(batch, 'start', { kind: say(names, 'batch.EOD').toLowerCase() })
  await openAfter(bank, 'OPER01', '/batch', closeTill, 'LOSE_REPLY')
  await page.getByRole('button', { name: start, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: start, exact: true }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await expect(page.getByRole('dialog').getByRole('combobox')).toBeDisabled()
  await bank.inspect('batch-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/batch\/BR1$/)
  await expect(page.getByRole('main').getByText(say(batch, 'result.CLOSE_DAY'), { exact: true })).toBeVisible()
})

/** The figures of a statement that adds up in front of the reader, in whole rupiah. The last one is the sum. */
const figuresOf = async (section: Locator): Promise<number[]> => {
  const figures = await section.locator('dl > div').evaluateAll((terms) => terms.map((term) => [term.getAttribute('data-sign'), term.querySelector('dd')!.textContent.replaceAll('.', '')] as const))
  return figures.map(([sign, figure]) => Number(figure) * (sign === '\u2212' ? -1 : 1))
}

test('the account page adds up after a transfer without a reply', async ({ page, bank, say }) => {
  await openAfter(bank, 'TELLER01', '/accounts/001400000001', () => undefined, 'LOSE_REPLY')
  const position = page.getByRole('region', { name: say(accounts, 'position'), exact: true })
  await expect.poll(() => figuresOf(position)).toEqual([13_150_000, 300_000, -950_000, 12_500_000])

  await bank.open('/transfer')
  await page.locator('#transfer-web-from').fill('001-400-000001')
  await page.keyboard.press('Escape')
  await page.locator('#transfer-web-to').fill('001-400-000002')
  await page.keyboard.press('Escape')
  await page.locator('#transfer-web-amount').fill('1000000')
  await page.locator('#transfer-web-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(transfer, 'post') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()

  await bank.open('/accounts/001400000001')
  await expect.poll(() => figuresOf(position)).toEqual([13_150_000, 300_000, -1_950_000, 11_500_000])
})

test('the till page adds up after a deposit without a reply', async ({ page, bank, say }) => {
  await openAfter(bank, 'TELLER01', '/till', () => undefined, 'LOSE_REPLY')
  const cash = page.getByRole('region', { name: say(till, 'cash'), exact: true })
  await expect.poll(() => figuresOf(cash)).toEqual([100_000_000, 0, -0, 100_000_000])

  await bank.open('/till/deposit')
  await page.locator('#cash-web-account').fill('001-400-000001')
  await page.keyboard.press('Escape')
  await page.locator('#cash-web-amount').fill('200000')
  await page.locator('#cash-web-pieces-100000').fill('2')
  await page.locator('#cash-web-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(till, 'deposit.post') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()

  await bank.open('/till')
  await expect.poll(() => figuresOf(cash)).toEqual([100_000_000, 200_000, -0, 100_200_000])
})

test('a risk decision without a reply is recorded once', async ({ page, bank, say }) => {
  await openAfter(bank, 'BACKOFC01', '/risk/RF1', ({ run }) => run('SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, 'MOBILE'), 'LOSE_REPLY')
  await page.getByRole('radio', { name: new RegExp(say(risk, 'decision.CLEARED')) }).check()
  await page.locator('#risk-note').fill('Contract of the customer seen')
  await page.locator('#risk-note').press('Enter')
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await expect(bank.message()).toHaveText(say(common, 'unknown.title'))
  await bank.inspect('risk-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(bank.message()).toHaveText(say(risk, 'message.CLEARED'))
})

test('a parameter request without a reply leads to its approval request', async ({ page, bank, say }) => {
  await openAfter(bank, 'ADMIN01', '/admin', () => undefined, 'LOSE_REPLY')
  await page.getByRole('button', { name: say(admin, 'change.of', { name: say(admin, 'param.risk.largeCash.idr') }) }).click()
  await page.locator('#parameter-value').fill('400.000.000')
  await page.locator('#parameter-reason').fill('Threshold of the new cash policy')
  await page.locator('#parameter-reason').press('Enter')
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('admin-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
})
