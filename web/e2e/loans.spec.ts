import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { loans } from '../src/i18n/loans.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { closeDays, must } from '../test/support/history'
import { breakNetwork, openAfter } from './books'
import { expect, test } from './support'

const DINA = '001-400-000001'

test('a loan officer requests a loan with its whole schedule in view, and the manager approves it', async ({ page, bank, say }) => {
  await bank.open('/loans')
  await bank.inspect('loans')
  await bank.actAs('LOANOFC01')
  await page.getByRole('button', { name: say(loans, 'new') }).click()
  await expect(page.getByRole('heading', { level: 1, name: say(loans, 'apply.title') })).toBeFocused()
  await bank.inspect('loan-empty')

  await page.getByRole('button', { name: say(loans, 'apply.review') }).last().click()
  await expect(page.getByRole('alert')).toBeFocused()
  await bank.inspect('loan-problems')

  await page.locator('#loan-application-settlement').fill(DINA)
  await page.locator('#loan-application-principal').fill('24000000')
  await page.locator('#loan-application-term').fill('12')
  await expect(page.getByText('2.132.371').first()).toBeVisible()
  await expect(page.getByRole('table', { name: say(loans, 'schedule.table') }).getByRole('row')).toHaveCount(14)
  await bank.inspect('loan-application')
  await page.getByRole('table', { name: say(loans, 'schedule.table') }).scrollIntoViewIfNeeded()
  await bank.inspect('loan-application-schedule')

  await page.locator('#loan-application-principal').press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: say(loans, 'apply.reviewTitle') })).toBeFocused()
  await bank.inspect('loan-review')
  await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page).toHaveURL(/#\/approvals\/AP1$/)
  await bank.settled()
  await expect(page.getByText('Rp2.132.371')).toBeVisible()
  await bank.inspect('loan-approval')
  await page.getByRole('button', { name: /Hendra Wijaya/ }).click()
  await page.getByRole('button', { name: say(approvals, 'approve') }).click()
  await expect(bank.message()).toContainText('NX40019')

  await bank.choose(say(nav, 'loans'))
  await page.getByRole(bank.narrow ? 'button' : 'link', { name: /Dina Laras|001-700-000002/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: say(loans, 'loan', { number: '001-700-000002' }) })).toBeVisible()
  await bank.settled()
  await bank.inspect('loan-new-in-books')
})

test('a missed instalment is paid with its penalty', async ({ page, bank, say }) => {
  await openAfter(bank, 'TELLER01', '/loans?show=due', async (client) => {
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000002', toAccountNo: '001400000001', amount: '7000000.00' })
    await closeDays(client, 4)
  })
  await expect(bank.message()).toHaveText(say(loans, 'message.due', { count: 1 }))
  await bank.inspect('loans-overdue')
  await page.getByRole(bank.narrow ? 'button' : 'link', { name: /Raka Putra|001-700-000001/ }).first().click()
  await expect(page.getByText(say(loans, 'calc.penalty', { number: 1, base: '1.066.185', rate: '5', days: 3, result: '438' }))).toBeVisible()
  await bank.settled()
  await bank.inspect('loan-overdue')
  await page.getByRole('heading', { name: say(loans, 'schedule') }).scrollIntoViewIfNeeded()
  await bank.inspect('loan-schedule')

  await page.getByRole('button', { name: say(loans, 'repay', { number: 1 }) }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('row', { name: /438/ })).toBeVisible()
  await dialog.getByRole('button', { name: say(loans, 'repay.send') }).click()
  await expect(dialog.locator('#loan-source')).toBeFocused()
  await bank.inspect('repay-refused')
  await dialog.locator('#loan-source').fill(DINA)
  await page.keyboard.press('Tab')
  await expect(dialog.getByText('Dina Laras').first()).toBeVisible()
  await bank.inspect('repay')
  await dialog.getByRole('button', { name: say(loans, 'repay.send') }).click()
  await expect(page).toHaveURL(/#\/journal\/NX4/)
  await bank.settled()
  await bank.inspect('repaid')
})

test('a payoff shows every component, asks for approval above the authority and survives a lost reply', async ({ page, bank, say }) => {
  await bank.open('/loans/001700000001')
  await breakNetwork(bank, 'LOSE_REPLY')
  await expect(page.getByText('12.110.466').first()).toBeVisible()
  await bank.inspect('loan')
  await page.getByRole('button', { name: say(loans, 'payoff.action') }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#loan-source').fill('003-410-000001')
  await page.keyboard.press('Tab')
  await expect(dialog.getByText('Bahari Logistik').first()).toBeVisible()
  await bank.inspect('payoff')
  await dialog.getByRole('button', { name: say(loans, 'payoff.send') }).click()
  await expect(dialog.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused()
  await bank.inspect('payoff-unknown')
  await page.reload()
  await page.getByRole('button', { name: say(common, 'unknown.check') }).click()
  await expect(page).toHaveURL(/#\/journal\/NX40019$/)
  await bank.open('/loans/001700000001')
  await expect(bank.message()).toHaveText(say(loans, 'loan.message.paidOff'))
  await bank.inspect('loan-paid-off')
})

test('a teller sees who requests loans', async ({ page, bank, say }) => {
  await bank.open('/loans/new')
  await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
  await bank.inspect('loan-denied')
})
