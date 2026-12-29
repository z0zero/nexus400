import { accounts } from '../src/i18n/accounts.id'
import { common } from '../src/i18n/common.id'
import { journal } from '../src/i18n/journal.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { transfer } from '../src/i18n/transfer.id'
import { expect, test, type Bank } from './support'

async function fillTransfer(bank: Bank) {
  await bank.page.locator('#transfer-web-from').fill('001-400-000001')
  await bank.page.locator('#transfer-web-to').fill('001-400-000002')
  await bank.page.locator('#transfer-web-amount').fill('500000')
}

test('several problems are listed together, one problem goes to its field', async ({ page, bank, say }) => {
  await bank.open('/transfer')
  await page.getByRole('button', { name: say(transfer, 'review') }).last().click()
  const summary = page.getByRole('alert')
  await expect(summary).toBeFocused()
  await expect(summary.getByRole('link')).toHaveCount(3)
  await bank.inspect('problems')
  await fillTransfer(bank)
  await page.locator('#transfer-web-amount').fill('500,000')
  await page.locator('#transfer-web-amount').press('Enter')
  await expect(page.locator('#transfer-web-amount')).toBeFocused()
  await expect(page.locator('#transfer-web-amount')).toHaveAttribute('aria-invalid', 'true')
  await bank.inspect('one-problem')
})

test('a lost reply is an unknown outcome until the status is checked', async ({ page, bank, say }) => {
  await bank.open('/transfer')
  await bank.breakNetwork('LOSE_REPLY')
  await fillTransfer(bank)
  await page.locator('#transfer-web-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(transfer, 'post') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('outcome-unknown')
  await page.reload()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeVisible()
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
})

test('a reload leads back to a request whose dialog is gone', async ({ page, bank, say }) => {
  await bank.open('/accounts/001400000001')
  await bank.actAs('CSR01')
  await bank.breakNetwork('LOSE_REPLY')
  await page.getByRole('button', { name: say(accounts, 'hold.place'), exact: true }).click()
  await page.locator('#hold-amount').fill('1500000')
  await page.locator('#hold-reason').fill('Court order')
  await page.getByRole('dialog').getByRole('button', { name: say(accounts, 'hold.place') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeVisible()
  await page.reload()
  await bank.settled()
  const notice = page.getByRole('group', { name: say(posting, 'open.title', { count: 1 }) })
  await expect(notice).toBeVisible()
  await bank.inspect('open-request')
  await notice.getByRole('button').click()
  await page.getByRole('dialog').getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(notice).toHaveCount(0)
})

test('nothing leaves the browser while it is offline, and reading says so', async ({ page, bank, say }) => {
  await bank.open('/journal')
  await bank.breakNetwork('OFFLINE')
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
  await page.locator('#transfer-web-amount').press('Enter')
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
