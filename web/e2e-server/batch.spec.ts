import { batch } from '../src/i18n/batch.id'
import { names } from '../src/i18n/names.id'
import { nav } from '../src/i18n/nav.id'
import { must } from './bank'
import { sql } from './stack'
import { expect, test } from './support'

test('a stopped end of day resumes where it stopped, then the month and the next day follow', async ({ page, bank, say }) => {
  const kind = (code: 'EOD' | 'EOM' | 'SOD') => say(names, `batch.${code}`).toLowerCase()
  const press = async (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const confirm = async (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  const start = say(batch, 'start', { kind: kind('EOD') })
  let run = ''
  await bank.signIn('OPER01', '/batch')
  await bank.inspect('batch')

  await test.step('an open till refuses the start', async () => {
    await press(start)
    await confirm(start)
    await expect(page.getByRole('group', { name: say(batch, 'tills.title') })).toBeFocused()
    await expect(page.getByRole('dialog')).toContainText(say(batch, 'tills.count', { count: 1 }))
    await bank.inspect('batch-open-till')
    await page.keyboard.press('Escape')
    await must('TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
  })

  await test.step('the run stops at a step and keeps what is done', async () => {
    await press(start)
    await page.getByRole('dialog').getByRole('combobox').selectOption('SAVINGS_ACCRUAL')
    await confirm(start)
    // The refused start above has used a number, and numbers may have gaps.
    await expect(page).toHaveURL(/#\/batch\/BR\d+$/)
    run = page.url().split('/').at(-1)!
    await expect(page.getByRole('group', { name: say(batch, 'stopped.title', { step: say(batch, 'step.SAVINGS_ACCRUAL') }) })).toBeVisible()
    await bank.inspect('batch-stopped')
    expect(sql("select count(*) from journal where business_date = '2026-01-30' and txn_code = 'ACS'")).toBe('0')
  })

  await test.step('the restart goes on at that step', async () => {
    await page.getByRole('link', { name: say(nav, 'batch'), exact: true }).last().click()
    const restart = say(batch, 'restart', { kind: kind('EOD') })
    await press(restart)
    await expect(page.getByRole('dialog')).toContainText(say(batch, 'dialog.resume', { step: say(batch, 'step.SAVINGS_ACCRUAL') }))
    await confirm(restart)
    await expect(page.getByRole('main').getByText(say(batch, 'result.CLOSE_DAY'), { exact: true })).toBeVisible()
    await bank.inspect('batch-complete')
    expect(sql(`select attempt_count, status from batch_run where run_id = '${run}'`)).toBe('2|COMPLETED')
  })

  for (const next of ['EOM', 'SOD'] as const) {
    await press(say(batch, 'continue', { kind: kind(next) }))
    await expect(page.getByRole('heading', { level: 1, name: say(nav, 'batch') })).toBeVisible()
    await press(say(batch, 'start', { kind: kind(next) }))
    await confirm(say(batch, 'start', { kind: kind(next) }))
    await expect(page).toHaveURL(/#\/batch\/BR\d+$/)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(say(names, `batch.${next}`))
  }
  await bank.open('/batch')
  await bank.inspect('batch-next-day')
  expect(sql('select business_date, state from business_day')).toBe('2026-02-02|OPEN')

  // The books of the server still agree with one another after the night.
  const { checks } = (await must('OPER01', 'RECONCILE', {})).result as { checks: { check: string; result: string }[] }
  expect(checks).toHaveLength(8)
  expect(checks.filter(({ result }) => result !== 'PASS')).toEqual([])
})
