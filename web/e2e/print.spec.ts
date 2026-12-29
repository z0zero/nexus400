import { common } from '../src/i18n/common.id'
import { ledger } from '../src/i18n/ledger.id'
import { transfer } from '../src/i18n/transfer.id'
import { expect, test } from './support'

test('a receipt prints as black on white without the menu and the keys', async ({ page, bank, say }) => {
  test.skip(bank.narrow, 'paper has one width')
  await bank.open('/transfer')
  await page.locator('#transfer-web-from').fill('001-400-000001')
  await page.locator('#transfer-web-to').fill('001-400-000002')
  await page.locator('#transfer-web-amount').fill('500000')
  await page.locator('#transfer-web-amount').press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: say(transfer, 'post') }).click()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
  await bank.settled()
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  await expect(page.getByRole('navigation')).toBeHidden()
  await expect(page.getByRole('contentinfo')).toBeHidden()
  await expect(page.getByText(say(common, 'mode.SIMULATION')).locator('visible=true')).toHaveCount(1)
  const colours = await page.getByRole('heading', { level: 1 }).evaluate((heading) => [getComputedStyle(heading).color, getComputedStyle(document.documentElement).colorScheme])
  expect(colours).toEqual(['rgb(0, 0, 0)', 'light'])
  await expect(page.getByRole('button', { name: say(common, 'print') })).toBeHidden()
  await page.screenshot({ path: 'test-results/screens/desktop/01-print.png', fullPage: true })
})

test('the books keep every column on a portrait sheet', async ({ page, bank, say }) => {
  test.skip(bank.narrow, 'paper has one width')
  await bank.open('/ledger')
  await bank.actAs('FINANCE01')
  await page.emulateMedia({ media: 'print' })
  await page.setViewportSize({ width: 718, height: 1040 })
  for (const path of ['/ledger', '/ledger/2010', '/reports/balance-sheet', '/reports/branch', '/reports/day']) {
    await bank.open(path)
    await expect(page.getByRole('group', { name: say(common, 'filters') })).toBeHidden()
    const beyond = await page.locator('main table').evaluateAll((tables) => tables.filter((table) => table.getBoundingClientRect().right > innerWidth).map((table) => table.querySelector('caption')?.textContent))
    expect(beyond, `${path} is cut at the margin`).toEqual([])
  }
  await bank.open('/ledger')
  const trial = page.getByRole('table', { name: say(ledger, 'trial.table', { currency: 'IDR' }) })
  await expect(trial.getByRole('columnheader')).toHaveCount(6)
  await page.screenshot({ path: 'test-results/screens/desktop/02-print-ledger.png', fullPage: true })
})
