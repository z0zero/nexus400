import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { customers } from '../src/i18n/customers.id'
import { journal } from '../src/i18n/journal.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { reconciliation } from '../src/i18n/reconciliation.id'
import { transfer } from '../src/i18n/transfer.id'
import { expect, test } from './support'

const DINA = '001400000001'
const RAKA = '001400000002'

/** One transfer from the customer file to a reconciled reversal, across both interfaces and three people. */
test('a Bandung transfer is posted, reversed by a second person and reconciled', async ({ page, bank, say, colorScheme }) => {
  // The dark runs post from the 5250 panel, the light runs from the web form.
  const from5250 = colorScheme === 'dark'
  const dialog = page.getByRole('dialog')
  const availableOf = (accountNo: string) => page.locator(`[data-available="${accountNo}"]:visible`)

  await test.step('day sheet', async () => {
    await bank.open('/')
    await expect(page.getByText(say(common, 'mode.SIMULATION')).first()).toBeVisible()
    await bank.inspect('day-sheet')
  })

  await test.step('choose Dina Laras in the customer list', async () => {
    await bank.choose(say(nav, 'customers'))
    await bank.inspect('customers')
    await page.getByRole('searchbox').fill('Dina')
    await page.getByRole(bank.narrow ? 'button' : 'link', { name: /Dina|001-?0000001|0010000001/ }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'Dina Laras' })).toBeVisible()
    await expect(availableOf(DINA)).toHaveText('12.500.000')
    await bank.inspect('customer-file')
    await page.getByRole('button', { name: `${say(customers, 'acc.start')}, 001-400-000001` }).click()
  })

  await test.step('fill the web form', async () => {
    await expect(page.getByRole('combobox', { name: say(transfer, 'from') }).first()).toHaveValue(/001-400-000001/)
    const to = page.locator('#transfer-web-to')
    await to.fill('Raka')
    await expect(page.getByRole('option').first()).toContainText('Raka Putra')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(to).toHaveValue(/001-400-000002/)
    await page.locator('#transfer-web-amount').fill('500000')
    await expect(page.getByText('Rp500.000').first()).toBeVisible()
    await bank.inspect('transfer-web')
  })

  await test.step('F9 shows the same draft on the 5250 panel', async () => {
    await page.locator('#transfer-web-amount').focus()
    await bank.functionKey('F9')
    await expect(page.locator('#transfer-5250-from')).toHaveValue(/001-?400-?000001/)
    await expect(page.locator('#transfer-5250-to')).toHaveValue(/001-?400-?000002/)
    await expect(page.locator('#transfer-5250-amount')).toHaveValue('500.000')
    await expect(page.locator('#transfer-5250-amount')).toBeFocused()
    await bank.inspect('transfer-5250')
    if (!from5250) {
      await bank.functionKey('F9')
      await expect(page.locator('#transfer-web-amount')).toBeFocused()
    }
  })

  await test.step('review, then post', async () => {
    await page.keyboard.press('Enter')
    if (from5250) await expect(page.getByRole('region', { name: /NXTRF02/ })).toBeVisible()
    else await expect(dialog.getByRole('heading', { name: say(transfer, 'review.title') })).toBeFocused()
    await bank.inspect('review')
    if (from5250) await page.keyboard.press('Enter')
    else await dialog.getByRole('button', { name: say(transfer, 'post') }).click()
    await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
    await expect(bank.message()).toContainText('NX40019')
    if (from5250) await expect(page.getByRole('region', { name: /NXTRF03/ })).toBeVisible()
    await bank.inspect('receipt')
    if (from5250 && page.viewportSize()!.width < 1360) await bank.functionKey('F9')
    await expect(page.locator(`[data-balance="${DINA}"]`)).toHaveText('Rp12.000.000')
    // The paper goes to Dina, so the balance of Raka stays off it. His file shows the credit.
    await expect(page.locator(`[data-balance="${RAKA}"]`)).toHaveCount(0)
    await bank.open('/customers/0010000002')
    await expect(availableOf(RAKA)).toHaveText('8.300.000')
    await bank.open('/receipt/NX40019')
  })

  await test.step('request the reversal', async () => {
    await page.getByRole('link', { name: say(transfer, 'receipt.open') }).click()
    await expect(page.getByRole('heading', { level: 1, name: say(journal, 'transaction', { reference: 'NX40019' }) })).toBeVisible()
    await bank.settled()
    await bank.inspect('transaction')
    await page.getByRole('button', { name: say(journal, 'reverse') }).click()
    await expect(dialog.getByRole('heading', { name: say(journal, 'reverse.title', { reference: 'NX40019' }) })).toBeFocused()
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(dialog.getByRole('textbox')).toBeFocused()
    await expect(dialog.getByText(say(posting, 'reason.empty'))).toBeVisible()
    await dialog.getByRole('textbox').fill('Wrong beneficiary')
    await bank.inspect('reversal-request')
    await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
    await expect(page).toHaveURL(/#\/approvals\/AP/)
    await expect(bank.message()).toHaveText(say(approvals, 'message.pending'))
    await bank.settled()
    await bank.inspect('approval-own')
  })

  await test.step('a head teller approves it', async () => {
    await page.getByRole('button', { name: /Yusuf Hamdani/ }).click()
    const approve = page.getByRole('button', { name: say(approvals, 'approve') })
    await expect(approve).toBeVisible()
    await bank.inspect('approval-decide')
    await approve.click()
    await expect(bank.message()).toHaveText(say(approvals, 'message.approved', { reference: 'NX40020' }))
    await bank.open('/customers/0010000001')
    await expect(availableOf(DINA)).toHaveText('12.500.000')
    await bank.open('/customers/0010000002')
    await expect(availableOf(RAKA)).toHaveText('7.800.000')
    await bank.open('/journal')
    await expect(page.getByText('NX40020').first()).toBeVisible()
    await bank.inspect('journal')
  })

  await test.step('back office reconciles the books', async () => {
    await bank.open('/reconciliation')
    await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
    await bank.inspect('denied')
    await page.getByRole('button', { name: /Fajar Nugroho/ }).click()
    await page.getByRole('button', { name: say(reconciliation, 'run') }).click()
    await expect(bank.message()).toContainText(say(reconciliation, 'result.PASS', { count: 8 }))
    await expect(page.getByText(say(common, 'status.PASS'), { exact: true }).locator('visible=true')).toHaveCount(8)
    await bank.inspect('reconciliation')
  })
})
