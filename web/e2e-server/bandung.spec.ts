import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { customers } from '../src/i18n/customers.id'
import { journal } from '../src/i18n/journal.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { reconciliation } from '../src/i18n/reconciliation.id'
import { transfer } from '../src/i18n/transfer.id'
import { sql } from './stack'
import { expect, test } from './support'

const DINA = '001400000001'
const RAKA = '001400000002'

for (const view of ['web form', '5250 panel'] as const)
  test(`a Bandung transfer from the ${view} is posted, reversed by a second person and reconciled`, async ({ page, bank, say }) => {
    const from5250 = view === '5250 panel'
    const shot = (name: string) => bank.inspect(`${from5250 ? '5250' : 'web'}-${name}`)
    const dialog = page.getByRole('dialog')
    const availableOf = (accountNo: string) => page.locator(`[data-available="${accountNo}"]:visible`)
    const booked = (accountNo: string) => sql(`select ledger_balance from account where account_no = '${accountNo}'`)

    await test.step('the customer brings the teller to the transfer', async () => {
      await bank.signIn('TELLER01')
      await expect(page.locator('[data-mode=REFERENCE]').first()).toHaveText(say(common, 'mode.REFERENCE'))
      await shot('day-sheet')
      await bank.choose(say(nav, 'customers'))
      await page.getByRole('searchbox').fill('Dina')
      await page.getByRole(bank.narrow ? 'button' : 'link', { name: /Dina|0010000001/ }).first().click()
      await expect(page.getByRole('heading', { level: 1, name: 'Dina Laras' })).toBeVisible()
      await expect(availableOf(DINA)).toHaveText('12.500.000')
      await shot('customer')
      await page.getByRole('button', { name: `${say(customers, 'acc.start')}, 001-400-000001` }).click()
    })

    await test.step('fill, review and post', async () => {
      const to = page.locator('#transfer-web-to')
      await to.fill('Raka')
      await expect(page.getByRole('option').first()).toContainText('Raka Putra')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await expect(to).toHaveValue(/001-400-000002/)
      await page.locator('#transfer-web-amount').fill('500000')
      if (from5250) {
        await bank.functionKey('F9')
        await expect(page.locator('#transfer-5250-amount')).toHaveValue('500.000')
        await expect(page.locator('#transfer-5250-amount')).toBeFocused()
      }
      await page.keyboard.press('Enter')
      if (from5250) await expect(page.getByRole('region', { name: /NXTRF02/ })).toBeVisible()
      else await expect(dialog.getByRole('heading', { name: say(transfer, 'review.title') })).toBeFocused()
      await shot('review')
      if (from5250) await page.keyboard.press('Enter')
      else await dialog.getByRole('button', { name: say(transfer, 'post') }).click()
      await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
      await expect(bank.message()).toContainText('NX40019')
      await shot('receipt')
      expect([booked(DINA), booked(RAKA)]).toEqual(['12000000.00', '8300000.00'])
    })

    await test.step('ask for the reversal', async () => {
      await bank.open('/journal/NX40019')
      await page.getByRole('button', { name: say(journal, 'reverse') }).click()
      await dialog.getByRole('textbox').fill('Wrong beneficiary')
      await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
      await expect(page).toHaveURL(/#\/approvals\/AP1$/)
      await expect(bank.message()).toHaveText(say(approvals, 'message.pending'))
      await expect(page.getByRole('button', { name: say(approvals, 'approve') })).toHaveCount(0)
      await expect(page.getByText('HEADTLR01')).toBeVisible()
      await shot('request')
    })

    await test.step('a head teller signs in and approves', async () => {
      await bank.actAs('HEADTLR01')
      await page.getByRole('button', { name: say(approvals, 'approve') }).click()
      await expect(bank.message()).toHaveText(say(approvals, 'message.approved', { reference: 'NX40020' }))
      await shot('approved')
      expect([booked(DINA), booked(RAKA)]).toEqual(['12500000.00', '7800000.00'])
      await bank.open('/journal/NX40019')
      await expect(page.getByText('NX40020').locator('visible=true').first()).toBeVisible()
      await shot('reversed')
    })

    await test.step('back office reconciles the books', async () => {
      await bank.open('/reconciliation')
      await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
      await shot('denied')
      await bank.actAs('BACKOFC01')
      await page.getByRole('button', { name: say(reconciliation, 'run') }).click()
      await expect(bank.message()).toContainText(say(reconciliation, 'result.PASS', { count: 8 }))
      await shot('reconciled')
    })
  })
