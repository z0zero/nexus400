import { admin } from '../src/i18n/admin.id'
import { batch } from '../src/i18n/batch.id'
import { common } from '../src/i18n/common.id'
import { names } from '../src/i18n/names.id'
import { risk } from '../src/i18n/risk.id'
import { closeTill, startAfter } from './history'
import { expect, test } from './support'

test('an end of day without a reply is found again by its key', async ({ page, bank, say }) => {
  const start = say(batch, 'start', { kind: say(names, 'batch.EOD').toLowerCase() })
  await startAfter(bank, 'OPER01', '/batch', closeTill, 'LOSE_REPLY')
  await page.getByRole('button', { name: start, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: start, exact: true }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await expect(page.getByRole('dialog').getByRole('combobox')).toBeDisabled()
  await bank.inspect('batch-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/batch\/BR1$/)
  await expect(page.getByRole('main').getByText(say(batch, 'result.CLOSE_DAY'), { exact: true })).toBeVisible()
})

test('a risk decision without a reply is recorded once', async ({ page, bank, say }) => {
  await startAfter(bank, 'BACKOFC01', '/risk/RF1', (run) => run('SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, 'MOBILE'), 'LOSE_REPLY')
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
  await startAfter(bank, 'ADMIN01', '/admin', () => undefined, 'LOSE_REPLY')
  await page.getByRole('button', { name: say(admin, 'change.of', { name: say(admin, 'param.risk.largeCash.idr') }) }).click()
  await page.locator('#parameter-value').fill('400.000.000')
  await page.locator('#parameter-reason').fill('Threshold of the new cash policy')
  await page.locator('#parameter-reason').press('Enter')
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('admin-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
})
