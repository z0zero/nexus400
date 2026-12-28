import { batch } from '../src/i18n/batch.id'
import { nav } from '../src/i18n/nav.id'
import { translate } from '../src/i18n/core'
import { names } from '../src/i18n/names.id'
import { closeTill, openAfter } from './history'
import { expect, test } from './support'

test('an open till stops end of day before anything runs', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.actAs('OPER01')
  await bank.choose(say(nav, 'batch'))
  await bank.inspect('batch')
  const start = page.getByRole('button', { name: say(batch, 'start', { kind: say(names, 'batch.EOD').toLowerCase() }) })
  await start.click()
  await bank.inspect('batch-ask')
  await page.getByRole('dialog').getByRole('button', { name: await start.last().textContent() ?? '' }).click()
  await expect(page.getByRole('group', { name: say(batch, 'tills.title') })).toBeFocused()
  await expect(page.getByRole('dialog')).toContainText('Arif Setiadi (TELLER01)')
  await bank.inspect('batch-tills')
})

test('a stopped end of day resumes where it stopped, then the month and the next day follow', async ({ page, bank, say, language }) => {
  const kind = (code: 'EOD' | 'EOM' | 'SOD') => translate(names, language, `batch.${code}`).toLowerCase()
  const press = async (name: string) => page.getByRole('button', { name, exact: true }).click()
  const confirm = async (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  await openAfter(bank, 'OPER01', '/batch', closeTill)

  await press(say(batch, 'start', { kind: kind('EOD') }))
  await page.getByRole('dialog').getByRole('combobox').selectOption('SAVINGS_ACCRUAL')
  await confirm(say(batch, 'start', { kind: kind('EOD') }))
  await expect(page).toHaveURL(/#\/batch\/BR1$/)
  await expect(page.getByRole('group', { name: say(batch, 'stopped.title', { step: say(batch, 'step.SAVINGS_ACCRUAL') }) })).toBeVisible()
  await bank.inspect('batch-stopped')

  await page.getByRole('link', { name: say(nav, 'batch'), exact: true }).last().click()
  await expect(page.getByText(say(batch, 'stop.STOPPED'), { exact: true })).toBeVisible()
  await bank.inspect('batch-stopped-day')

  await press(say(batch, 'restart', { kind: kind('EOD') }))
  await expect(page.getByRole('dialog')).toContainText(say(batch, 'dialog.resume', { step: say(batch, 'step.SAVINGS_ACCRUAL') }))
  await bank.inspect('batch-restart')
  await confirm(say(batch, 'restart', { kind: kind('EOD') }))
  await expect(page.getByRole('main').getByText(say(batch, 'result.CLOSE_DAY'), { exact: true })).toBeVisible()
  await bank.inspect('batch-complete')

  for (const [next, run] of [['EOM', 'BR2'], ['SOD', 'BR3']] as const) {
    await press(say(batch, 'continue', { kind: kind(next) }))
    await expect(page.getByRole('heading', { level: 1, name: say(nav, 'batch') })).toBeVisible()
    if (next === 'EOM') await bank.inspect('batch-month-end')
    await press(say(batch, 'start', { kind: kind(next) }))
    await confirm(say(batch, 'start', { kind: kind(next) }))
    await expect(page).toHaveURL(new RegExp(`#/batch/${run}$`))
  }
  await bank.inspect('batch-next-day')
  await bank.open('/batch')
  await bank.inspect('batch-history')

  // Beside the menu of a small screen the outcome of every run stays in sight.
  await page.setViewportSize({ width: 1024, height: 900 })
  const history = page.getByRole('table', { name: say(batch, 'runs') })
  await expect(history.getByRole('columnheader', { name: say(batch, 'run.attempts') })).toHaveCount(0)
  expect(await history.evaluate((table) => table.getBoundingClientRect().right - table.parentElement!.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
})
