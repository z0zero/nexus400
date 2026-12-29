import type { Page } from '@playwright/test'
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

test('the header switches the language', async ({ page, bank, language }) => {
  test.skip(bank.narrow, 'the switches are in the settings dialog there')
  await bank.open('/')
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await page.getByRole('button', { name: 'ID, Bahasa Indonesia' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'id')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(nav.id.daySheet)
})

/** What the three settings change on the screen: the words, the colours and the room of a row. */
const looksOf = (page: Page) =>
  page.evaluate(() => {
    const ground = getComputedStyle(document.body).backgroundColor
    return {
      language: document.documentElement.lang,
      title: document.querySelector('h1')!.textContent,
      dark: ground.match(/\d+/g)!.slice(0, 3).every((part) => Number(part) < 64),
      row: Math.round(document.querySelector('main tbody tr')!.getBoundingClientRect().height),
    }
  })

test('language, theme and row height change at once and are remembered', async ({ page, bank, language }) => {
  const other = language === 'en' ? 'id' : 'en'
  await bank.open('/fx')
  const before = await looksOf(page)
  expect(before).toMatchObject({ language, title: nav[language].fx })

  if (bank.narrow) await page.getByRole('button', { name: nav[language]['menu.open'] }).click()
  await page.getByRole('button', { name: nav[language]['strip.settings'], exact: true }).click()
  const dialog = page.getByRole('dialog')
  // The dialog stays open, so what is seen behind it changed with the press and not with the closing.
  await dialog.getByRole('radio', { name: nav[language]['strip.density.comfortable'] }).check()
  await expect.poll(async () => (await looksOf(page)).row, 'more room for a row').toBeGreaterThan(before.row)
  await dialog.getByRole('radio', { name: nav[language][before.dark ? 'strip.theme.light' : 'strip.theme.dark'] }).check()
  await expect.poll(async () => (await looksOf(page)).dark).toBe(!before.dark)
  await dialog.getByRole('radio', { name: other === 'id' ? 'Indonesia' : 'English' }).check()
  await expect(dialog.getByRole('heading', { name: nav[other]['strip.settings'] })).toBeVisible()
  const chosen = await looksOf(page)
  expect(chosen).toMatchObject({ language: other, title: nav[other].fx, dark: !before.dark })

  // The first tab sets its language on every load, for the tests. A second one has only what was remembered.
  const later = await page.context().newPage()
  for (const load of [() => later.goto('/#/fx'), () => later.reload()]) {
    await load()
    await expect(later.locator('main tbody tr').first()).toBeVisible()
    expect(await looksOf(later)).toEqual(chosen)
  }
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
