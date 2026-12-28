import type { Page } from '@playwright/test'
import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { till } from '../src/i18n/till.id'
import { expect, test } from './support'

// Several people and many inspected states in one story, so it needs more than the usual minute on a busy machine.
test.slow()

/** Types pieces into the count of a form, for example { 100000: 250 }. */
async function count(page: Page, form: string, pieces: Readonly<Record<number, number>>): Promise<void> {
  for (const [note, amount] of Object.entries(pieces)) await page.locator(`#${form}-pieces-${note}`).fill(String(amount))
}

test('a teller serves two customers in cash and closes the till with a shortage', async ({ page, bank, say }) => {
  const dialog = page.getByRole('dialog')

  await test.step('the open till with its cash book', async () => {
    await bank.open('/')
    await bank.choose(say(nav, 'till'))
    await expect(page.getByText('NX40012').first()).toBeVisible()
    await bank.inspect('till-open')
  })

  await test.step('a deposit is refused until the notes match, then posted', async () => {
    await bank.functionKey('F6')
    await expect(page.getByRole('heading', { level: 1, name: say(till, 'deposit.title') })).toBeVisible()
    await page.locator('#cash-web-account').fill('001-400-000001')
    await page.keyboard.press('Escape')
    await page.locator('#cash-web-amount').fill('2750000')
    await count(page, 'cash-web', { 100000: 27, 50000: 0 })
    await page.keyboard.press('Enter')
    await expect(page.locator('#cash-web-pieces-100000')).toBeFocused()
    await expect(bank.message()).toContainText('Rp2.700.000')
    await bank.inspect('deposit-count-differs')
    await count(page, 'cash-web', { 50000: 1 })
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('heading', { name: say(till, 'deposit.review.title') })).toBeFocused()
    await bank.inspect('deposit-review')
    await dialog.getByRole('button', { name: say(till, 'deposit.post') }).click()
    await expect(page).toHaveURL(/#\/till\/receipt\/NX40019$/)
    await expect(bank.message()).toContainText('NX40019')
    await expect(page.locator('[data-balance="001400000001"]')).toHaveText('Rp15.250.000')
    await bank.inspect('deposit-receipt')
  })

  await test.step('a withdrawal on the 5250 panel keeps the draft of the web form', async () => {
    await bank.open('/till/withdrawal')
    await page.locator('#cash-web-account').fill('001-400-000002')
    await page.keyboard.press('Escape')
    await page.locator('#cash-web-amount').fill('1.250.000')
    await bank.functionKey('F8')
    await expect(page.locator('#cash-web-pieces-100000')).toHaveValue('12')
    await expect(page.locator('#cash-web-pieces-50000')).toHaveValue('1')
    await bank.functionKey('F9')
    await expect(page.locator('#cash-5250-account')).toHaveValue('001-400-000002')
    await expect(page.locator('#cash-5250-pieces-100000')).toHaveValue('12')
    await bank.settled()
    await bank.inspect('withdrawal-5250')
    await page.locator('#cash-5250-amount').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('region', { name: /NXCSW02/ })).toBeVisible()
    await bank.inspect('withdrawal-5250-confirm')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#\/till\/receipt\/NX40020$/)
    await bank.inspect('withdrawal-5250-receipt')
  })

  await test.step('the count of the drawer says what a shortage means', async () => {
    await bank.open('/till/close')
    // 100.000.000 + 2.750.000 - 1.250.000 = 101.500.000 expected. 50.000 is missing.
    await count(page, 'till-close', { 100000: 1014, 50000: 1 })
    await expect(page.getByText(say(till, 'verdict.short', { amount: 'Rp50.000' }))).toBeVisible()
    await bank.inspect('close-shortage')
    // A bigger one needs a second person.
    await count(page, 'till-close', { 100000: 1012 })
    await expect(page.getByText(say(till, 'verdict.short', { amount: 'Rp250.000' }))).toBeVisible()
    await bank.inspect('close-beyond-limit')
    await count(page, 'till-close', { 100000: 1014 })
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('heading', { name: say(till, 'close.review.title') })).toBeFocused()
    await bank.inspect('close-review')
    await dialog.getByRole('button', { name: say(till, 'close.post') }).click()
    await expect(page).toHaveURL(/#\/till\/receipt\/NX40021$/)
    await bank.inspect('close-receipt')
    await page.getByRole('button', { name: say(till, 'till') }).last().click()
    await expect(page.getByRole('heading', { name: say(till, 'earlier') })).toBeVisible()
    await bank.inspect('till-closed')
  })
})

test('a large float waits for approval and the head teller closes the till of a colleague', async ({ page, bank, say }) => {
  const dialog = page.getByRole('dialog')
  const approve = page.getByRole('button', { name: say(approvals, 'approve') })

  await test.step('TELLER02 asks for more than the own authority', async () => {
    await bank.open('/till')
    await bank.actAs('TELLER02')
    await count(page, 'till-open', { 100000: 600 })
    await expect(page.getByText(/Rp50\.000\.000/).first()).toBeVisible()
    await bank.inspect('opening-over-authority')
    await page.keyboard.press('Enter')
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
    await bank.open('/till')
    await expect(page.getByRole('group', { name: say(till, 'waiting.title', { count: 1 }) })).toBeVisible()
    await bank.inspect('opening-waits')
    await bank.open('/till/deposit')
    await expect(page.getByRole('heading', { name: say(till, 'noTill.title') })).toBeVisible()
    await bank.inspect('deposit-without-till')
  })

  await test.step('the head teller sees the branch, decides and balances', async () => {
    await bank.actAs('HEADTLR01')
    await bank.open('/till/branch')
    await expect(page.locator('[data-balancing]')).toHaveText('0')
    await bank.inspect('branch-with-request')
    await page.getByRole(bank.narrow ? 'button' : 'row', { name: /Lia Maharani/ }).first().click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
    await bank.settled()
    await bank.inspect('opening-decide')
    await approve.click()
    await bank.open('/till/branch')
    await expect(page.getByText('Lia Maharani').first()).toBeVisible()
    await expect(page.locator('[data-balancing]')).toHaveText('0')
    await bank.inspect('branch-two-tills')
  })

  await test.step('a difference on a colleague\u2019s till needs a third person', async () => {
    await bank.open('/till/close/TELLER02')
    await count(page, 'till-close', { 100000: 599 })
    await bank.inspect('close-colleague')
    await page.keyboard.press('Enter')
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
    await bank.settled()
    await bank.inspect('close-colleague-waits')
  })

  await test.step('finance reads the cash of every branch and cannot open a till', async () => {
    await bank.actAs('FINANCE01')
    await bank.open('/till')
    await page.locator('#till-branch').selectOption('002')
    await bank.settled()
    await bank.inspect('branch-finance')
    await bank.open('/till/deposit')
    await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
  })
})
