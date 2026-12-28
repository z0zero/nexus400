import { accounts } from '../src/i18n/accounts.id'
import { common } from '../src/i18n/common.id'
import { deposits } from '../src/i18n/deposits.id'
import { nav } from '../src/i18n/nav.id'
import { expect, test, type Bank } from './support'

const DEPOSIT = '001500000001'

async function fillPlacement(bank: Bank, from: string, amount: string) {
  await bank.page.locator('#deposit-from').fill(from)
  await bank.page.keyboard.press('Escape')
  await bank.page.locator('#deposit-amount').fill(amount)
}

test('a deposit is placed with its value at maturity in front', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.choose(say(nav, 'deposits'))
  await bank.inspect('deposits')
  await bank.functionKey('F6')
  await expect(page).toHaveURL(/#\/deposits\/new$/)
  await bank.settled()
  await bank.inspect('placement-empty')
  await page.locator('#deposit-amount').fill('7999999')
  await page.locator('#deposit-amount').press('Enter')
  await expect(page.getByRole('alert')).toBeFocused()
  await bank.inspect('placement-problems')
  await fillPlacement(bank, '001-410-000001', '10000000')
  // 10,000,000 x 3.5% x 90 / 365 = 86,301; 20% tax 17,260; 10,069,041 on 30 April.
  await expect(page.getByText('10.069.041', { exact: true })).toBeVisible()
  await bank.inspect('placement')
  await page.locator('#deposit-amount').press('Enter')
  await bank.inspect('placement-review')
  await page.getByRole('dialog').getByRole('button', { name: say(deposits, 'new.post') }).click()
  await expect(page).toHaveURL(/#\/deposits\/001500000002\?reference=NX40019$/)
  await bank.settled()
  await expect(bank.message()).toContainText('NX40019')
  await bank.inspect('placed')
})

test('an amount above the limit waits for a second person', async ({ page, bank, say }) => {
  await bank.open('/deposits/new')
  await fillPlacement(bank, '003-410-000001', '75000000')
  await page.locator('#deposit-amount').press('Enter')
  await bank.inspect('placement-above-limit')
  await page.getByRole('dialog').getByRole('button', { name: say(deposits, 'new.submit') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
  await bank.settled()
  await bank.inspect('placement-waiting')
})

test('the instruction changes at once, a break needs a decision', async ({ page, bank, say }) => {
  await bank.open(`/deposits/${DEPOSIT}`)
  await bank.inspect('deposit')
  await page.getByRole('button', { name: say(deposits, 'instruction.change'), exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: say(deposits, 'instruction.ROLLOVER_ALL') }).check()
  await bank.inspect('instruction')
  await dialog.getByRole('button', { name: say(deposits, 'instruction.change') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(bank.message()).toHaveAttribute('data-tone', 'ok')

  await page.getByRole('button', { name: say(deposits, 'break'), exact: true }).click()
  await page.locator('#break-reason').fill('Hospital bill')
  await bank.inspect('break')
  await dialog.getByRole('button', { name: say(accounts, 'sendForApproval') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
  await bank.actAs('HEADTLR01')
  await bank.open(`/deposits/${DEPOSIT}`)
  await bank.inspect('deposit-request-open')
})

test('a role without the service sees who has it', async ({ page, bank, say }) => {
  await bank.open(`/deposits/${DEPOSIT}`)
  await bank.actAs('BRMGR01')
  await expect(page.getByRole('button', { name: say(deposits, 'break') })).toHaveCount(0)
  await bank.inspect('deposit-manager')
  await bank.open('/deposits/new')
  await bank.inspect('placement-denied')
})

test('a lost reply and a lost line are told apart', async ({ page, bank, say }) => {
  await bank.open('/deposits/new')
  await bank.breakNetwork('LOSE_REPLY')
  await fillPlacement(bank, '001-410-000001', '10000000')
  await page.locator('#deposit-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(deposits, 'new.post') }).click()
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('placement-unknown')
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/deposits\/001500000002\?reference=NX40019$/)
  await bank.open('/deposits')
  await bank.breakNetwork('OFFLINE')
  await expect(page.getByRole('group', { name: say(common, 'offline.title') }).first()).toBeVisible()
  await bank.inspect('deposits-offline')
})
