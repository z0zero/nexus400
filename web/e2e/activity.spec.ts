import { activity } from '../src/i18n/activity.id'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { closeTill, openAfter } from './history'
import { expect, test } from './support'

test('demo traffic arrives command by command in the monitor', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.actAs('AUDITOR01')
  await bank.choose(say(nav, 'activity'))
  await expect(page.getByRole('heading', { name: say(activity, 'commands.none.title') })).toBeVisible()
  await bank.inspect('activity-empty')

  await page.getByRole('button', { name: say(activity, 'traffic') }).click()
  await bank.inspect('activity-ask')
  await page.getByRole('button', { name: say(activity, 'traffic.send', { count: 12 }) }).click()
  await expect(page.getByRole('button', { name: say(activity, 'traffic.stop') })).toBeVisible()
  await expect(bank.message()).toHaveText(say(activity, 'message', { count: 12, refused: 2 }))
  await bank.inspect('activity')
  const commands = page.getByRole(bank.narrow ? 'list' : 'table', { name: say(activity, 'commands') })
  await commands.scrollIntoViewIfNeeded()
  await bank.inspect('activity-commands')

  if (bank.narrow) await page.getByText(say(common, 'filters'), { exact: true }).click()
  await page.getByLabel(say(activity, 'filter.outcome')).selectOption('REJECTED')
  await expect(commands.getByRole(bank.narrow ? 'listitem' : 'row')).toHaveCount(bank.narrow ? 2 : 3)
  await bank.inspect('activity-refused')
})

test('an operator sees the batches and who may read commands', async ({ page, bank, say }) => {
  await openAfter(bank, 'OPER01', '/activity', ({ run }) => {
    closeTill({ run })
    run('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: '2026-01-30' })
    run('OPER01', 'BATCH_RUN', { kind: 'EOM', businessDate: '2026-01-30', failAtStep: 'MONTHLY_FEE' })
  })
  await expect(page.getByText(say(activity, 'commands.hidden'))).toBeVisible()
  await bank.inspect('activity-operator')
})
