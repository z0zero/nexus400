import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { common } from '../src/i18n/common.id'
import { must } from './bank'
import { sql } from './stack'
import { expect, test, type ServerBank } from './support'

const DINA = '001400000001'

async function saved(page: Page, press: string): Promise<string[]> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: press, exact: true }).click()])
  return (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/)
}

/** Every reference of a list, page by page, as a person turns the pages. */
async function references(bank: ServerBank, next: string): Promise<string[]> {
  const found: string[] = []
  for (;;) {
    await bank.settled()
    const texts = await bank.page.getByRole('main').getByText(/^NX4\d{4}$/).locator('visible=true').allTextContents()
    // The rows of the next page replace the ones of this page.
    found.push(...texts)
    const button = bank.page.getByRole('button', { name: next, exact: true })
    if (await button.isDisabled()) return found
    await button.click()
    await expect(bank.page.getByRole('main').getByText(texts[0]!, { exact: true }).locator('visible=true')).toHaveCount(0)
  }
}

test('lists turn their pages and files hold every row, as the database has them', async ({ page, bank, say }) => {
  test.setTimeout(240_000)
  for (let count = 1; count <= 45; count += 1) await must('TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '001400000002', amount: `${count}000.00`, narrative: count === 1 ? '=SUM(A1)' : undefined })

  await bank.signIn('TELLER01', '/journal')
  const listed = await references(bank, say(common, 'nextPage'))
  await bank.inspect('journal-last-page')
  expect(listed).toEqual(sql('select reference from journal order by journal_no desc').split('\n'))

  await bank.open(`/accounts/${DINA}/statement`)
  const statement = await saved(page, say(common, 'csv'))
  await bank.inspect('statement-saved')
  // Headings, the opening balance, the entries, the closing balance.
  expect(statement.length - 3).toBe(Number(sql(`select count(*) from journal_line where account_no = '${DINA}' and business_date >= date '2026-01-30' - 30`)))
  expect(statement.at(-1)!.split(',').at(-1)).toBe(sql(`select ledger_balance from account where account_no = '${DINA}'`))
  expect(statement.join('\n')).toContain("'=SUM(A1)")

  await bank.signOut()
  await bank.signIn('FINANCE01', '/ledger')
  const trial = await saved(page, say(common, 'csv'))
  await bank.open('/reports/balance-sheet')
  const sheet = await saved(page, say(common, 'csv'))
  expect([trial.length > 10, sheet.length > 5]).toEqual([true, true])
  await bank.inspect('balance-sheet')
})
