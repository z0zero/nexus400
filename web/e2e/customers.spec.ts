import { accounts } from '../src/i18n/accounts.id'
import { common } from '../src/i18n/common.id'
import { customers } from '../src/i18n/customers.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { expect, test } from './support'

const DINA = '0010000001'

test('a new customer is registered once and gets an account', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.actAs('CSR01')
  await bank.choose(say(nav, 'customers'))
  await bank.inspect('customers-service')
  await bank.functionKey('F6')
  await expect(page).toHaveURL(/#\/customers\/new$/)
  await bank.settled()
  await bank.inspect('register-empty')

  await page.locator('#customer-name').fill('Dina Laras')
  await expect(page.getByRole('checkbox', { name: say(customers, 'form.another') })).toBeVisible()
  await page.locator('#customer-name').press('Enter')
  await expect(page.getByRole('checkbox')).toBeFocused()
  await bank.inspect('register-namesake')

  await page.locator('#customer-name').fill('')
  await page.locator('#customer-email').fill('rani@invalid')
  await page.locator('#customer-phone').fill('12')
  await page.locator('#customer-phone').press('Enter')
  await expect(page.getByRole('alert')).toBeFocused()
  await bank.inspect('register-problems')

  await page.locator('#customer-name').fill('Rani Kartika')
  await page.locator('#customer-riskRating').selectOption('HIGH')
  await page.locator('#customer-email').fill('rani@example.invalid')
  await page.locator('#customer-phone').fill('SYN-0010000008')
  await expect(page.getByText(say(customers, 'new.similar.none'))).toBeVisible()
  await bank.inspect('register')
  await page.locator('#customer-phone').press('Enter')
  await bank.inspect('register-review')
  await page.getByRole('dialog').getByRole('button', { name: say(customers, 'register') }).click()
  await expect(page).toHaveURL(/#\/customers\/0010000008\?registered=1$/)
  await bank.settled()
  await expect(bank.message()).toHaveAttribute('data-tone', 'ok')
  await bank.inspect('registered')
  await bank.functionKey('F6')
  await expect(page.locator('#opening-customer')).toHaveValue('0010000008')
})

test('a change shows old and new value before it is saved', async ({ page, bank, say }) => {
  await bank.open(`/customers/${DINA}`)
  await bank.inspect('customer-teller')
  await bank.actAs('CSR01')
  await bank.inspect('customer-service')
  await page.getByRole('button', { name: say(customers, 'edit') }).click()
  await page.locator('#edit-riskRating').selectOption('HIGH')
  await page.locator('#edit-phone').fill('SYN-0999')
  await bank.inspect('customer-edit')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: say(customers, 'edit.save') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(bank.message()).toHaveAttribute('data-tone', 'ok')
  await expect(page.getByText('SYN-0999')).toBeVisible()

  await page.getByRole('button', { name: say(customers, 'status.INACTIVE') }).click()
  await expect(dialog.getByRole('link')).toHaveCount(3)
  await bank.inspect('customer-status-obstacles')
})

test('an inactive file says what it cannot do, and a request shows on the file', async ({ page, bank, say }) => {
  await bank.open('/customers/0020000003')
  await expect(bank.message()).toContainText(say(customers, 'file.inactive'))
  await bank.actAs('CSR21')
  await bank.inspect('customer-inactive')
  await bank.actAs('CSR01')
  await bank.open('/accounts/001400000001')
  await page.getByRole('button', { name: say(accounts, 'restrict') }).click()
  await page.getByRole('dialog').getByRole('radio').nth(1).check()
  await page.locator('#restrict-reason').fill('Card lost')
  await page.getByRole('dialog').getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
  await bank.open(`/customers/${DINA}`)
  await expect(page.getByRole(bank.narrow ? 'button' : 'link', { name: /AP1\b/ })).toBeVisible()
  await bank.inspect('customer-request-open')
})

test('a role without the service is told who has it, and a lost reply makes no second file', async ({ page, bank, say }) => {
  await bank.open('/customers/new')
  await bank.inspect('register-denied')
  await bank.actAs('CSR01')
  await bank.breakNetwork('LOSE_REPLY')
  await page.locator('#customer-name').fill('Rani Kartika')
  await page.locator('#customer-name').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(customers, 'register') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('register-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/customers\/0010000008\?registered=1$/)
  await bank.breakNetwork('OFFLINE')
  await expect(page.getByRole('group', { name: say(common, 'offline.title') }).first()).toBeVisible()
  await bank.inspect('customer-offline')
})
