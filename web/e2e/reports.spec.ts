import { common } from '../src/i18n/common.id'
import { reports } from '../src/i18n/reports.id'
import { closeDays, must } from '../test/support/history'
import { openAfter } from './history'
import { beforeRoles, expect, test } from './support'

const DINA = '001400000001'

test('a branch manager reads the reports of the branch and sees who reads the rest', async ({ page, bank, say }) => {
  await bank.open('/reports')
  await bank.actAs('BRMGR01')
  await bank.open('/reports')
  await expect(bank.message()).toHaveText(say(reports, 'message', { open: 5, total: 6 }))
  await bank.inspect('reports')
  await page.getByRole('link', { name: say(reports, 'branch') }).click()
  await expect(page.getByRole('heading', { level: 1, name: say(reports, 'branch') })).toBeFocused()
  await bank.settled()
  await bank.inspect('report-branch')
  await page.getByRole('heading', { name: say(reports, 'maturity') }).scrollIntoViewIfNeeded()
  await bank.inspect('report-maturity')
  await bank.open('/reports/branch?branch=003')
  await expect(page.getByText(say(reports, 'loans.none'))).toBeVisible()
  await bank.inspect('report-branch-without-loans')
  await bank.open('/reports/cash')
  await expect(bank.message()).toContainText('8.510.000.000')
  await bank.inspect('report-cash')
  await bank.open('/reports/balance-sheet')
  await expect(page.getByText(beforeRoles(say(reports, 'lines.closed')))).toBeVisible()
  await expect(page.getByRole('link', { name: /1010/ })).toHaveCount(0)
})

test('finance follows a figure of the balance sheet to its lines', async ({ page, bank, say }) => {
  await openAfter(bank, 'FINANCE01', '/reports/balance-sheet', async ({ client }) => {
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '002400000001', amount: '500000.00' })
    await closeDays(client, 1)
  })
  await expect(bank.message()).toHaveText(say(reports, 'balance.message.ok'))
  await bank.inspect('report-balance')
  await page.getByRole('link', { name: say(reports, 'balance.current') }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: say(reports, 'income') })).toBeFocused()
  await bank.settled()
  await bank.inspect('report-income')
  await page.getByRole('link', { name: /^4010/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^4010/ })).toBeFocused()
  await bank.settled()
  await bank.inspect('report-income-lines')
  await bank.open('/reports/income-statement?from=2026-01-05&to=2026-01-09')
  await expect(page.getByText(say(reports, 'income.empty'))).toBeVisible()
  await bank.inspect('report-income-empty')
})

test('open items are shown by age', async ({ page, bank, say }) => {
  await bank.open('/reports')
  await bank.actAs('BACKOFC01')
  await bank.open('/reports/ageing')
  await expect(bank.message()).toHaveText(say(reports, 'ageing.message.none'))
  await bank.inspect('report-ageing-none')
  await openAfter(bank, 'BACKOFC01', '/reports/ageing', async ({ client }) => {
    await must(client, 'TILL_CLOSE', { countedAmount: '99950000.00' })
    client.demo!.actAs('SVCCHNL')
    await must(client, 'INCOMING_CREDIT', { rail: 'BIFAST', toAccountNo: '009400000009', amount: '1250000', senderBank: 'BANK-C', senderName: 'Toko Sinar Abadi' }, 'RAIL')
    client.demo!.actAs('TELLER01')
    await closeDays(client, 1)
  })
  await expect(page.getByRole('heading', { name: say(reports, 'ageing.summary') })).toBeVisible()
  await bank.settled()
  await bank.inspect('report-ageing')
})

test('the day report lists the journals behind a total', async ({ page, bank, say }) => {
  await bank.open('/reports/day')
  await expect(page.getByRole('heading', { name: say(reports, 'day.types') })).toBeVisible()
  await bank.settled()
  await bank.inspect('report-day')
  await page.getByRole('button', { name: /^(Internal transfer|Transfer internal)$/ }).click()
  await expect(page).toHaveURL(/type=TRF/)
  await bank.settled()
  await page.getByRole('heading', { name: say(reports, 'day.journals'), exact: true }).scrollIntoViewIfNeeded()
  await bank.inspect('report-day-type')
  await bank.open('/reports/day?date=2026-01-25')
  await expect(page.getByText(say(reports, 'day.none'))).toBeVisible()
  await bank.inspect('report-day-none')
})

test('a report prints on paper without filters and buttons', async ({ page, bank, say }) => {
  test.skip(bank.narrow, 'paper has one width')
  await bank.open('/reports')
  await bank.actAs('FINANCE01')
  await bank.open('/reports/balance-sheet')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('#balance-date')).toBeHidden()
  await expect(page.getByText(say(common, 'mode.SIMULATION.long'))).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: say(reports, 'balance') })).toBeVisible()
  await page.setViewportSize({ width: 794, height: 1123 })
  await page.screenshot({ path: 'test-results/screens/desktop/01-report-print.png', fullPage: true })
})
