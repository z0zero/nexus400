import type { Page } from '@playwright/test'
import { lab } from '../src/i18n/lab.id'
import { nav } from '../src/i18n/nav.id'
import { expect, test } from './support'

/** Brings the figures to the top of the window, where a reader would have them. */
const showFigures = (page: Page, title: string) => page.getByRole('heading', { name: title }).evaluate((heading) => heading.scrollIntoView({ block: 'start' }))

test('the failure lab breaks a copy and leaves the bank alone', async ({ bank, page, say }) => {
  await bank.open('/lab')
  await expect(page.getByText(say(lab, 'verdict.none'), { exact: true })).toHaveCount(12)
  await bank.inspect('lab')

  await page.getByRole('button', { name: say(lab, 'run.all', { count: 12 }) }).click()
  await expect(page.getByText(say(lab, 'verdict.held'), { exact: true })).toHaveCount(12)
  await expect(bank.message()).toHaveText(say(lab, 'message', { held: 12, tried: 12 }))
  await bank.inspect('lab-all-held')

  // Nothing was posted in the bank of the visitor.
  await bank.open('/journal')
  await expect(page.getByText('NX40018').first()).toBeVisible()
  await expect(page.getByText('NX40019')).toHaveCount(0)
})

test('one experiment shows its hypothesis, what was observed and the rule', async ({ bank, page, say }) => {
  await bank.open('/lab/interruption')
  await expect(page.getByText(say(lab, 'observed.none'))).toBeVisible()
  await bank.inspect('lab-hypothesis')
  await page.getByRole('button', { name: say(lab, 'interruption.action') }).click()
  await expect(page.getByRole('group', { name: say(lab, 'held') })).toBeFocused()
  await expect(page.getByText('NX40019')).toBeVisible()
  await bank.inspect('lab-observed')
  await showFigures(page, say(lab, 'readings'))
  await bank.inspect('lab-figures')
  await showFigures(page, say(lab, 'evidence'))
  await bank.inspect('lab-evidence')

  for (const id of ['lost-reply', 'unanswered', 'restart', 'deadlock', 'repeat', 'changed', 'withdrawals', 'self-approval', 'unbalanced', 'closed-day', 'seal'] as const) {
    await page.getByRole('link', { name: say(lab, 'next', { name: say(lab, `${id}.title`) }) }).click()
    await expect(page.getByRole('heading', { level: 1, name: say(lab, `${id}.title`) })).toBeVisible()
    await page.getByRole('button', { name: say(lab, `${id}.action`) }).click()
    await expect(page.getByRole('group', { name: say(lab, 'held') })).toBeVisible()
    await bank.inspect(`lab-${id}`)
  }
  await showFigures(page, say(lab, 'readings'))
  await bank.inspect('lab-seal-figures')
  await page.getByRole('link', { name: say(lab, 'place', { page: say(nav, 'audit') }) }).click()
  await expect(page).toHaveURL(/#\/audit\/seals$/)
})
