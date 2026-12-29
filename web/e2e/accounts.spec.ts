import { readFile } from 'node:fs/promises'
import { accounts } from '../src/i18n/accounts.id'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { expect, test } from './support'

const DINA = '001400000001'

interface Catalogue {
  errors: { symbol: string; en: string; id: string }[]
}
/** The text of the shared catalogue, read from the contract itself. */
async function catalogueText(symbol: string, language: 'en' | 'id'): Promise<string> {
  const { errors } = JSON.parse(await readFile(new URL('../../contracts/catalog/errors.json', import.meta.url), 'utf8')) as Catalogue
  return errors.find((error) => error.symbol === symbol)?.[language] ?? symbol
}

test('an account is found by its number and shows what it allows', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.choose(say(nav, 'accounts'))
  await bank.inspect('accounts')
  await page.getByRole('searchbox').fill('nobody at all')
  await expect(page.getByText(say(accounts, 'empty.title'))).toBeVisible()
  await bank.inspect('accounts-empty')
  await page.getByRole('searchbox').fill('001-400-000007')
  await expect(page.getByText(say(accounts, 'list.count', { count: 1 }))).toBeVisible()
  await page.getByRole('searchbox').press('Enter')
  await expect(page).toHaveURL(/#\/accounts\/001400000007$/)
  await bank.settled()
  await bank.inspect('account-restricted')
})

test('a hold follows its request from the desk to the release of the approver', async ({ page, bank, say }) => {
  await bank.open(`/accounts/${DINA}`)
  await bank.inspect('account-teller')
  await bank.actAs('CSR01')
  await bank.functionKey('F6')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: say(accounts, 'hold.place') }).click()
  await expect(page.locator('#hold-amount')).toHaveAttribute('aria-invalid', 'true')
  await page.locator('#hold-amount').fill('500000')
  await page.locator('#hold-reason').fill('Guarantee 88')
  await bank.inspect('hold')
  await dialog.getByRole('button', { name: say(accounts, 'hold.place') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(bank.message()).toHaveAttribute('data-tone', 'ok')
  await bank.inspect('hold-placed')

  await page.getByRole('button', { name: new RegExp(`^${say(accounts, 'hold.release')}, `) }).click()
  await bank.inspect('hold-release')
  await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
  await bank.open(`/accounts/${DINA}`)
  await expect(page.getByRole('region', { name: say(accounts, 'requests') }).getByRole(bank.narrow ? 'button' : 'link', { name: /AP1\b/ })).toBeVisible()
  await bank.inspect('account-request-open')
})

test('closing shows the obstacles, then interest, tax and payout', async ({ page, bank, say }) => {
  await bank.open(`/accounts/${DINA}`)
  await bank.actAs('CSR01')
  await page.getByRole('button', { name: say(accounts, 'close'), exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: say(posting, 'submit') })).toHaveCount(0)
  await bank.inspect('close-obstacles')
  await page.keyboard.press('Escape')
  await bank.open('/accounts/001400000005')
  await page.getByRole('button', { name: say(accounts, 'close'), exact: true }).click()
  await page.locator('#close-payout').fill('002-400-000001')
  await page.keyboard.press('Escape')
  await page.locator('#close-reason').fill('Moves abroad')
  await bank.inspect('close')
  await page.getByRole('dialog').getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
})

test('the bank has the last word on a loan that customer service cannot see', async ({ page, bank, say, language }) => {
  await bank.open('/accounts/001400000002')
  await bank.actAs('CSR01')
  await page.getByRole('button', { name: say(accounts, 'close'), exact: true }).click()
  await page.locator('#close-payout').fill('001-400-000001')
  await page.keyboard.press('Escape')
  await page.locator('#close-reason').fill('Moves abroad')
  await page.getByRole('dialog').getByRole('button', { name: say(posting, 'submit') }).click()
  const refusal = page.getByRole('dialog').getByRole('group', { name: await catalogueText('BALANCE_NOT_ZERO', language) })
  await expect(refusal).toBeFocused()
  await bank.inspect('close-refused')
})

test('a dormant account is reactivated only by request', async ({ page, bank, say }) => {
  await bank.open('/accounts/001400000006')
  await bank.actAs('CSR01')
  await bank.inspect('account-dormant')
  await page.getByRole('button', { name: say(accounts, 'reactivate'), exact: true }).first().click()
  await page.locator('#reactivate-reason').fill('Customer came to the branch')
  await bank.inspect('reactivate')
})

test('a statement keeps its period, prints on white paper and exports the same lines', async ({ page, bank, say }) => {
  await bank.open(`/accounts/${DINA}/statement`)
  await bank.inspect('statement')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: say(common, 'csv'), exact: true }).click()])
  const rows = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/)
  // Headings, the opening balance, the entries of the page, the closing balance.
  const count = rows.length - 3
  expect(count).toBeGreaterThan(0)
  const amounts = rows.slice(1).map((row) => row.split(',').slice(-3).map((text) => Number(text.replace('.', ''))))
  const moved = amounts.reduce((sum, [debit = 0, credit = 0]) => sum - debit + credit, 0)
  expect(amounts[0]![2]! + moved).toBe(amounts.at(-1)![2])
  await expect(page.getByText(say(accounts, 'entries.count', { count }))).toBeVisible()
  if (bank.narrow) return
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  await expect(page.getByRole('navigation')).toBeHidden()
  await expect(page.getByRole('button', { name: say(common, 'csv'), exact: true })).toBeHidden()
  await expect(page.getByText(say(common, 'mode.SIMULATION')).locator('visible=true')).toHaveCount(1)
  await page.screenshot({ path: 'test-results/screens/desktop/02-statement-print.png', fullPage: true })
})

test('opening an account survives a lost reply', async ({ page, bank, say }) => {
  await bank.open('/accounts/open?cif=0010000004')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await bank.inspect('open-denied')
  await bank.actAs('CSR01')
  await expect(page.locator('#opening-customer')).toHaveValue('0010000004')
  await bank.breakNetwork('LOSE_REPLY')
  await bank.inspect('open')
  await page.locator('#opening-customer').press('Enter')
  await bank.inspect('open-review')
  await page.getByRole('dialog').getByRole('button', { name: say(accounts, 'open'), exact: true }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('open-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/accounts\/0014\d{8}\?opened=1$/)
  await bank.settled()
  await bank.inspect('opened')
})

test('an account cannot be read while the browser is offline', async ({ page, bank, say }) => {
  await bank.open(`/accounts/${DINA}`)
  await bank.breakNetwork('OFFLINE')
  await expect(page.getByRole('group', { name: say(common, 'offline.title') }).first()).toBeVisible()
  await bank.inspect('account-offline')
})
