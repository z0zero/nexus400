import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { ledger } from '../src/i18n/ledger.id'
import { posting } from '../src/i18n/posting.id'
import { closeDays, must } from '../test/support/history'
import { openAfter } from './history'
import { expect, test } from './support'

test('the trial balance proves itself and leads to the lines and their journals', async ({ page, bank, say }) => {
  await bank.open('/ledger')
  await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
  await bank.actAs('FINANCE01')
  await bank.open('/ledger')
  await expect(bank.message()).toHaveText(say(ledger, 'message.balanced'))
  await bank.inspect('ledger')
  await page.getByRole('heading', { name: say(ledger, 'trial', { currency: 'USD' }) }).scrollIntoViewIfNeeded()
  await bank.inspect('ledger-usd')

  if (bank.narrow) {
    // The other columns scroll, and the GL account stays beside every figure.
    const account = page.getByRole('table', { name: say(ledger, 'trial.table', { currency: 'IDR' }) }).getByRole('link', { name: /^1010/ })
    const before = (await account.boundingBox())!.x
    await account.evaluate((link) => (link.closest('[role=group]')!.scrollLeft = 120))
    await expect.poll(async () => (await account.boundingBox())!.x).toBe(before)
    await page.getByText(say(common, 'filters')).first().click()
  }
  await page.locator('#ledger-branch').selectOption('001')
  await expect(page).toHaveURL(/branch=001/)
  await bank.settled()
  await bank.inspect('ledger-branch')

  await page.getByRole('link', { name: /^2010/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: /^2010/ })).toBeFocused()
  await bank.settled()
  await bank.inspect('ledger-account')
  await bank.open('/ledger/1010?from=2026-01-30&to=2026-01-30')
  await bank.inspect('ledger-vault')
  await bank.open('/ledger/4030')
  await expect(page.getByText(say(ledger, 'lines.empty'))).toBeVisible()
  await bank.inspect('ledger-no-lines')
  await bank.open('/ledger/9999')
  await expect(page.getByText(say(ledger, 'account.missing', { gl: '9999' }))).toBeVisible()
  await bank.inspect('ledger-missing')
})

test('finance prepares a journal, corrects it and a second officer approves it', async ({ page, bank, say }) => {
  await bank.open('/ledger')
  await bank.actAs('FINANCE01')
  await page.getByRole('button', { name: say(ledger, 'entry.new') }).click()
  await expect(page.getByRole('heading', { level: 1, name: say(ledger, 'entry.title') })).toBeFocused()
  await bank.settled()
  await bank.inspect('entry-empty')
  await page.getByRole('button', { name: say(ledger, 'entry.start.expense') }).click()
  await expect(page.locator('#gl-entry-lines-0-debit')).toBeFocused()
  await page.locator('#gl-entry-lines-0-debit').fill('2500000')
  await page.locator('#gl-entry-lines-0-branch').selectOption('001')
  await page.locator('#gl-entry-lines-1-credit').fill('2000000')
  await page.locator('#gl-entry-lines-1-credit').press('Enter')
  await expect(page.locator('#gl-entry-lines-1-credit')).toBeFocused()
  await bank.inspect('entry-unbalanced')

  await bank.functionKey('F6')
  await expect(page.locator('#gl-entry-lines-2-gl')).toBeFocused()
  await page.locator('#gl-entry-lines-2-gl').selectOption('5010')
  await page.locator('#gl-entry-lines-2-credit').fill('500000')
  await page.locator('#gl-entry-lines-2-credit').press('Enter')
  await expect(page.locator('#gl-entry-lines-2-gl')).toBeFocused()
  await bank.inspect('entry-closed-account')
  // The head office keeps no cash in its vault, Bandung does.
  await page.locator('#gl-entry-lines-2-gl').selectOption('1010')
  await page.locator('#gl-entry-lines-2-credit').press('Enter')
  await expect(page.locator('#gl-entry-lines-2-credit')).toBeFocused()
  await bank.inspect('entry-vault')
  await page.locator('#gl-entry-lines-2-branch').selectOption('001')
  await bank.inspect('entry-ready')
  await page.locator('#gl-entry-lines-2-credit').press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: say(ledger, 'entry.reviewTitle') })).toBeFocused()
  await bank.inspect('entry-review')
  await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
  await bank.settled()
  await expect(page.getByRole('table', { name: say(posting, 'entries') })).toBeVisible()
  await bank.inspect('entry-approval')
  await page.getByRole('button', { name: /Intan Permata/ }).click()
  await page.getByRole('button', { name: say(approvals, 'approve') }).click()
  await expect(page.getByText(say(common, 'status.APPROVED')).first()).toBeVisible()
  await bank.open('/ledger/5900')
  await expect(page.getByText('2.500.000').first()).toBeVisible()
})

test('a request whose reply was lost is checked, not repeated', async ({ page, bank, say }) => {
  await bank.open('/ledger')
  await bank.actAs('FINANCE01')
  await bank.open('/ledger/entry')
  await page.getByRole('button', { name: say(ledger, 'entry.start.tax') }).click()
  await page.locator('#gl-entry-lines-0-debit').fill('1000')
  await page.locator('#gl-entry-lines-1-credit').fill('1000')
  await page.locator('#gl-entry-lines-1-credit').press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await bank.breakNetwork('LOSE_REPLY')
  await page.locator('#gl-entry-lines-1-credit').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page.getByText(say(common, 'unknown.title')).first()).toBeVisible()
  await bank.inspect('entry-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
})

test('snapshots stand beside the ledger of their date', async ({ page, bank, say }) => {
  await bank.open('/ledger')
  await bank.actAs('FINANCE01')
  await bank.open('/ledger/snapshots')
  await expect(page.getByText(say(ledger, 'snapshots.none'))).toBeVisible()
  await bank.inspect('snapshots-none')
  await openAfter(bank, 'FINANCE01', '/ledger/snapshots', async ({ client }) => {
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '002400000001', amount: '500000.00' })
    await closeDays(client, 1)
  })
  await expect(page.getByRole('heading', { name: 'IDR' })).toBeVisible()
  await bank.settled()
  await bank.inspect('snapshots')
})
