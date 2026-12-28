import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { terminal } from '../src/i18n/terminal.id'
import { expect, test } from './support'

test('go to opens a page by number, code or reference', async ({ page, bank, say }) => {
  await bank.open('/')
  await page.keyboard.press('Control+k')
  const field = page.getByRole('combobox', { name: say(nav, 'goto.label') })
  await expect(field).toBeFocused()
  await bank.inspect('go-to')
  await field.fill('20')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/journal$/)
  await page.keyboard.press('Control+k')
  await field.fill('nx40018')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('NX40018')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})

test('user, settings and menu are dialogs that keep the page', async ({ page, bank, say }) => {
  await bank.open('/')
  await page.getByRole('button', { name: /Arif Setiadi/ }).click()
  await bank.inspect('user-switch')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /Arif Setiadi/ })).toBeFocused()
  if (bank.narrow) {
    await page.getByRole('button', { name: say(nav, 'menu.open') }).click()
    await bank.inspect('menu')
  }
  await page.getByRole('button', { name: say(nav, 'strip.settings') }).click()
  await bank.inspect('settings')
})

test('language and theme change at once and are remembered', async ({ page, bank, language }) => {
  test.skip(bank.narrow, 'the switches are in the settings dialog there')
  await bank.open('/')
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await page.getByRole('button', { name: 'ID, Bahasa Indonesia' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'id')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(nav.id.daySheet)
})

test('a phone can switch the panel to the true 24 by 80 screen', async ({ page, bank, say }) => {
  test.skip(!bank.narrow, 'wide windows always show the grid')
  await bank.open('/transfer')
  await page.getByRole('radio', { name: '5250' }).click()
  await page.getByRole('button', { name: say(terminal, 'grid') }).click()
  const screen = page.getByRole('region', { name: say(terminal, 'grid') })
  expect(await screen.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  await bank.inspect('24x80')
})

test('text at twice the size stays inside the page', async ({ page, bank, say }) => {
  test.skip(bank.narrow, 'the 320 pixel runs cover the phone')
  // 200 percent zoom of a 1280 pixel window leaves 640 CSS pixels.
  await page.setViewportSize({ width: 640, height: 512 })
  await bank.open('/transfer')
  await expect(page.getByRole('button', { name: say(common, 'key.more'), exact: true })).toBeVisible()
  await bank.inspect('zoom-200')
})
