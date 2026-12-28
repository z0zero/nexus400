import { common } from '../src/i18n/common.id'
import { journal } from '../src/i18n/journal.id'
import { nav } from '../src/i18n/nav.id'
import { transfer } from '../src/i18n/transfer.id'
import { expect, test, type Bank } from './support'

/** What the demo network does with the next command, set before the page reads it. */
async function breakNetwork(bank: Bank, condition: string) {
  await bank.page.evaluate((value) => sessionStorage.setItem('nexus400.network', JSON.stringify({ version: 1, value })), condition)
  await bank.page.reload()
  await bank.settled()
}

async function fillTransfer(bank: Bank) {
  await bank.page.locator('#web-from').fill('001-400-000001')
  await bank.page.locator('#web-to').fill('001-400-000002')
  await bank.page.locator('#web-amount').fill('500000')
}

test('several problems are listed together, one problem goes to its field', async ({ page, bank, say }) => {
  await bank.open('/transfer')
  await page.getByRole('button', { name: say(transfer, 'review') }).last().click()
  const summary = page.getByRole('alert')
  await expect(summary).toBeFocused()
  await expect(summary.getByRole('link')).toHaveCount(3)
  await bank.inspect('problems')
  await fillTransfer(bank)
  await page.locator('#web-amount').fill('500,000')
  await page.locator('#web-amount').press('Enter')
  await expect(page.locator('#web-amount')).toBeFocused()
  await expect(page.locator('#web-amount')).toHaveAttribute('aria-invalid', 'true')
  await bank.inspect('one-problem')
})

test('a lost reply is an unknown outcome until the status is checked', async ({ page, bank, say }) => {
  await bank.open('/transfer')
  await breakNetwork(bank, 'LOSE_REPLY')
  await fillTransfer(bank)
  await page.locator('#web-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(transfer, 'post') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('outcome-unknown')
  await page.reload()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeVisible()
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
})

test('nothing leaves the browser while it is offline, and reading says so', async ({ page, bank, say }) => {
  await bank.open('/journal')
  await breakNetwork(bank, 'OFFLINE')
  await expect(page.getByRole('group', { name: say(common, 'offline.title') })).toBeVisible()
  await bank.inspect('offline')
})

test('a full browser storage is announced after the posting', async ({ page, bank, say }) => {
  await bank.open('/transfer')
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'nexus400.snapshot') throw new DOMException('full', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
  await fillTransfer(bank)
  await page.locator('#web-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(transfer, 'post') }).click()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
  await expect(page.getByRole('group', { name: say(nav, 'storage.FAILED') })).toBeVisible()
  await bank.settled()
  await bank.inspect('storage-failed')
})

test('the journal opens details beside the list and returns to the row', async ({ page, bank, say }) => {
  await bank.open('/journal?type=TRF')
  await expect(page.getByText(say(journal, 'count', { count: 6 }))).toBeVisible()
  const row = bank.narrow ? page.getByRole('button', { name: /NX40018/ }) : page.getByRole('row', { name: /NX40018/ })
  await row.click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: say(journal, 'transaction', { reference: 'NX40018' }) })).toBeFocused()
  await bank.inspect('inspector')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('unknown addresses and references explain themselves', async ({ page, bank, say }) => {
  await bank.open('/journal/NX99999')
  await expect(page.getByRole('heading', { name: say(journal, 'transaction.missing', { reference: 'NX99999' }) })).toBeVisible()
  await bank.inspect('missing-transaction')
  await bank.open('/nowhere')
  await expect(page.getByRole('heading', { level: 1, name: say(nav, 'missing.title') })).toBeVisible()
})
