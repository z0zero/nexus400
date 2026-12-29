import { openAfter } from '../history'
import { expect, test } from '../support'

/** Screens of the seeded bank without a time of day. Together they hold most shared parts: menu, dock, form, entries, table, facts, terminal. */
const SCREENS = [
  { name: 'transfer', user: 'TELLER01', path: '/transfer' },
  { name: 'accounts', user: 'TELLER01', path: '/accounts' },
  { name: 'balance-sheet', user: 'FINANCE01', path: '/reports/balance-sheet' },
  { name: 'approvals', user: 'BRMGR01', path: '/approvals' },
  { name: 'terminal', user: 'TELLER01', path: '/terminal' },
] as const

for (const { name, user, path } of SCREENS)
  test(`${name} looks as before`, async ({ page, bank }) => {
    await openAfter(bank, user, path, () => undefined)
    await page.evaluate(() => document.fonts.ready)
    // The page keeps its focus ring. A blinking cursor in a field does not belong in a picture.
    await expect(page).toHaveScreenshot(`${name}.png`, { caret: 'hide' })
  })
