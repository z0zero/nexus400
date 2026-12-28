import { admin } from '../src/i18n/admin.id'
import { approvals } from '../src/i18n/approvals.id'
import { names } from '../src/i18n/names.id'
import { nav } from '../src/i18n/nav.id'
import { posting } from '../src/i18n/posting.id'
import { expect, test } from './support'

const LARGE_CASH = 'param.risk.largeCash.idr'

test('one administrator asks for a new value and another approves it', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.actAs('ADMIN01')
  await bank.choose(say(nav, 'admin'))
  const change = page.getByRole('button', { name: say(admin, 'change.of', { name: say(admin, LARGE_CASH) }) })
  await expect(change).toBeVisible()
  await bank.inspect('admin-parameters')
  await change.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
  await bank.inspect('admin-incomplete')
  await page.locator('#parameter-value').fill('400.000.000')
  await page.locator('#parameter-reason').fill('Threshold of the new cash policy')
  await bank.inspect('admin-ask')
  await dialog.getByRole('button', { name: say(posting, 'submit') }).click()
  await expect(page.getByRole('heading', { name: say(approvals, 'change') })).toBeVisible()
  await bank.inspect('admin-waiting')

  await page.getByRole('button', { name: /Reza Fadillah/ }).click()
  await page.getByRole('button', { name: say(approvals, 'approve'), exact: true }).click()
  await expect(bank.message()).toContainText(say(approvals, 'message.approved', { reference: '' }).split(' ')[0]!)
  await page.goto('/#/admin')
  await expect(page.getByText('Rp400.000.000').first()).toBeVisible()
  await bank.inspect('admin-changed')
})

test('everyone can read the limits, products, calendar and rights', async ({ page, bank, say }) => {
  await bank.open('/admin')
  await expect(page.getByText(say(admin, 'parameters.read'))).toBeVisible()
  await bank.inspect('admin-read-only')
  for (const view of ['limits', 'products', 'calendar', 'roles'] as const) {
    await page.getByRole('tab', { name: say(admin, `view.${view}`) }).click()
    await bank.inspect(`admin-${view}`)
    // On a phone a description has the whole row. Beside the name it would become a column of single words.
    if (view === 'roles' && bank.narrow) {
      const row = page.getByRole('button', { name: new RegExp(say(names, 'op.TRANSFER_INTERNAL')) })
      const [outer, approval] = [await row.boundingBox(), await row.getByText(say(admin, 'approval.full.OVER_AUTHORITY')).boundingBox()]
      expect(approval!.width).toBeGreaterThan(outer!.width * 0.6)
    }
  }
  if (bank.narrow) await page.getByText('Filter', { exact: true }).click()
  await page.locator('#admin-role').selectOption('HEAD_TELLER')
  await expect(page.getByText(say(admin, 'role.scope.BRANCH'), { exact: true })).toBeVisible()
  await bank.inspect('admin-role')
})
