import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { common } from '../src/i18n/common.id'
import { parity } from '../src/i18n/parity.id'
import { scenarios } from '../src/i18n/scenarios.id'
import { expect, test } from './support'

/** Brings a section to the top of the window, where a reader would have it. */
const show = (page: Page, title: string) => page.getByRole('heading', { level: 2, name: title, exact: true }).evaluate((heading) => heading.scrollIntoView({ block: 'start' }))

test('the engines and their scenarios, recorded and tried in this browser', async ({ bank, page, say }) => {
  await bank.open('/parity')
  await expect(page.getByText(say(parity, 'tally.pending')).first()).toBeVisible()
  await expect(page.getByText(say(parity, 'tally.match', { match: 68, count: 68 }))).toHaveCount(4)
  await bank.inspect('parity')

  await page.getByRole('button', { name: say(parity, 'live.run', { count: 68 }) }).click()
  await expect(page.getByRole('group', { name: say(parity, 'live.match', { count: 68 }) })).toBeVisible({ timeout: 30_000 })
  await expect(bank.message()).toHaveText(say(parity, 'message.live', { match: 68, count: 68 }))
  await show(page, say(parity, 'live'))
  await bank.inspect('parity-live')

  await page.getByRole('button', { name: say(parity, 'area.cash') }).click()
  await expect(page).toHaveURL(/area=cash/)
  await expect(page.getByRole('combobox', { name: say(parity, 'area') })).toBeFocused()
  await bank.inspect('parity-area')

  await page.getByText(say(scenarios, 'SC-009'), { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: say(scenarios, 'SC-009') })).toBeVisible()
  await bank.settled()

  // Nothing was posted in the bank of the visitor.
  await bank.open('/journal')
  await expect(page.getByText('NX40018').first()).toBeVisible()
  await expect(page.getByText('NX40019')).toHaveCount(0)
})

test('one scenario, value by value', async ({ bank, page, say }) => {
  await bank.open('/parity/SC-001-bandung-transfer')
  await expect(page.getByRole('group', { name: say(parity, 'verdict.match', { engine: say(parity, 'engine.reference') }) })).toBeVisible()
  await bank.inspect('scenario')
  await show(page, say(parity, 'result'))
  await bank.inspect('scenario-result')

  // A changed value has to be found, and shown at its place.
  await page.getByRole('combobox', { name: say(parity, 'mutate.label') }).selectOption('side')
  await expect(page.getByRole('group', { name: say(parity, 'verdict.changed') })).toBeVisible()
  await expect(page.getByText('journals.J1.lines[0].drCr')).toBeVisible()
  await bank.inspect('scenario-changed')
  await expect(page.getByRole('tab', { name: say(parity, 'part.differs', { name: say(parity, 'part.journals'), count: 1 }) })).toHaveAttribute('aria-selected', 'true')
  await show(page, say(parity, 'document'))
  await expect(page.getByText(say(parity, 'differs'), { exact: true })).toBeVisible()
  await bank.inspect('scenario-journals-changed')

  await page.getByRole('button', { name: say(parity, 'detail.run') }).click()
  await expect(page.getByRole('group', { name: say(parity, 'verdict.match', { engine: say(parity, 'engine.live') }) })).toBeFocused()
  for (const part of ['balances', 'ledger', 'products', 'open'] as const) {
    await page.getByRole('tab', { name: say(parity, `part.${part}`) }).click()
    await show(page, say(parity, 'document'))
    await bank.inspect(`scenario-${part}`)
  }

  await page.getByRole('tab', { name: say(parity, 'part.steps') }).click()
  await page.getByRole('button', { name: /^2\. / }).click()
  await expect(page.getByRole('dialog').getByText('sc001-reversal-request')).toBeVisible()
  await bank.inspect('scenario-step')
})

test('an IBM i has given nothing yet, and the page says how it would', async ({ bank, page, say }) => {
  await bank.open('/parity/SC-012-month-end?engine=native')
  await expect(page.getByRole('group', { name: say(parity, 'verdict.pending', { engine: say(parity, 'engine.native') }) })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: say(parity, 'actual') })).toHaveCount(0)
  await show(page, say(parity, 'result'))
  await bank.inspect('scenario-pending')
  await page.getByRole('link', { name: say(parity, 'verdict.pending.steps') }).click()
  await expect(page.getByRole('group', { name: say(parity, 'native.title') })).toBeVisible()
  await bank.inspect('parity-native')
  await show(page, say(parity, 'native.steps'))
  await bank.inspect('parity-native-steps')
})

test('measurements stand beside their date, commit and limits', async ({ bank, page, say }) => {
  await bank.open('/parity')
  await page.getByRole('tab', { name: say(parity, 'view.measured') }).click()
  await bank.inspect('measured')
  for (const section of ['contention', 'benchmark', 'data', 'tests'] as const) {
    await show(page, say(parity, section))
    await bank.inspect(`measured-${section}`)
  }
  await show(page, say(parity, 'benchmark'))
  await page.getByRole('button', { name: say(parity, 'record') }).nth(2).click()
  await expect(page.getByRole('dialog').getByText('python3 tools/evidence/benchmark.py')).toBeVisible()
  const { observed } = JSON.parse(readFileSync(new URL('../../evidence/reference/benchmark-transfers.json', import.meta.url), 'utf8')) as { observed: { processorsBusyBeforeTheRun: number } }
  const share = (observed.processorsBusyBeforeTheRun * 100).toFixed(1).replace('.', ',')
  await expect(page.getByRole('dialog').getByText(say(parity, 'benchmark.limits.busy', { share }))).toBeVisible()
  await bank.inspect('measured-record')
  await page.getByRole('dialog').getByRole('button', { name: say(common, 'close') }).click()
  await page.getByRole('button', { name: say(parity, 'checks.show') }).first().click()
  await bank.inspect('measured-checks')
  await page.getByRole('dialog').getByRole('button', { name: say(common, 'close') }).click()

  await page.getByRole('tab', { name: say(parity, 'view.files') }).click()
  await expect(page.getByText(say(parity, 'files.other'), { exact: true })).toHaveCount(0)
  await expect(page.getByText(say(parity, 'result.PENDING'), { exact: true })).toBeVisible()
  await bank.inspect('files')
})

test('an address without a scenario leads back to the list', async ({ bank, page, say }) => {
  await bank.open('/parity/SC-999-nothing')
  await expect(page.getByRole('heading', { name: say(parity, 'detail.missing') })).toBeVisible()
  await bank.inspect('scenario-missing')
})
