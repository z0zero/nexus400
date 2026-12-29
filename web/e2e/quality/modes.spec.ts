import type { Page } from '@playwright/test'
import { openAfter } from '../history'
import { test } from '../support'
import type { Finding } from './audit'
import { busyDay, placesOf } from './places'
import { settle } from './looks'

const { places } = await placesOf()

/** The distances WCAG 1.4.12 asks a page to survive. */
const SPACING = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }'

/** What moves although the person asked for less motion. */
const moving = (page: Page): Promise<Finding[]> =>
  page.evaluate(() => {
    const longest = (list: string) => Math.max(...list.split(',').map((time) => parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000)))
    const running = document.getAnimations().filter((animation) => animation.playState === 'running').map((animation) => ({ rule: 'motion', text: (animation as CSSTransition).transitionProperty ?? (animation as CSSAnimation).animationName ?? 'animation', detail: 'runs' }))
    const styled = [...document.querySelectorAll('body *')].flatMap((element) => {
      const style = getComputedStyle(element)
      return longest(style.transitionDuration) > 1 || (style.animationName !== 'none' && longest(style.animationDuration) > 1) ? [{ rule: 'motion', text: `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}`, detail: `${style.transitionDuration} ${style.animationDuration}` }] : []
    })
    return [...running, ...styled]
  })

/** Controls on paper, a table that is wider than the sheet, and light ink of the dark theme. */
const onPaper = (page: Page): Promise<Finding[]> =>
  page.evaluate(() => {
    const found: { rule: string; text: string; detail: string }[] = []
    const shown = (element: Element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && element.getClientRects().length > 0
    // A value in a field and the reference in a row are text on paper. What still looks like something to press is not.
    const plain = (element: Element) => {
      const { borderTopWidth, backgroundColor, textDecorationLine } = getComputedStyle(element)
      return element.matches('input, select, textarea, td button, th button, li button') && borderTopWidth === '0px' && backgroundColor === 'rgba(0, 0, 0, 0)' && textDecorationLine === 'none'
    }
    for (const control of document.querySelectorAll('footer, button:not([role=tab]), input, select, textarea, [role=tab]:not([aria-selected=true])')) if (shown(control) && !plain(control)) found.push({ rule: 'paper', text: control.textContent?.trim().slice(0, 40) || control.tagName.toLowerCase(), detail: `${control.tagName.toLowerCase()} is printed` })
    for (const table of document.querySelectorAll('table')) if (shown(table) && table.getBoundingClientRect().right > innerWidth + 1) found.push({ rule: 'paper', text: table.caption?.textContent ?? 'table', detail: `is ${Math.round(table.getBoundingClientRect().right - innerWidth)} pixels wider than the sheet` })
    for (const text of document.querySelectorAll('main :is(h1, h2, h3, p, td, th, dt, dd)')) {
      const [red = 0, green = 0, blue = 0] = getComputedStyle(text).color.match(/[\d.]+/g)?.map(Number) ?? []
      if (shown(text) && red + green + blue > 480) found.push({ rule: 'paper', text: text.textContent?.trim().slice(0, 40) ?? '', detail: `is too light for white paper: ${getComputedStyle(text).color}` })
    }
    return found
  })

/** What stays in place while the page scrolls must leave most of a low window to the work. */
const crowding = (page: Page): Promise<Finding[]> =>
  page.evaluate(() => {
    const fixed = [...document.querySelectorAll('body *')].filter((element) => ['fixed', 'sticky'].includes(getComputedStyle(element).position) && element.checkVisibility() && element.getBoundingClientRect().width > innerWidth / 2)
    const taken = fixed.reduce((sum, element) => sum + element.getBoundingClientRect().height, 0)
    return taken > innerHeight / 4 ? [{ rule: 'covered', text: document.title, detail: `${Math.round(taken)} of ${innerHeight} pixels do not scroll` }] : []
  })

/** The forced colours have to be in force, or the picture shows something else. */
const forced = (page: Page): Promise<Finding[]> =>
  page.evaluate(() => (matchMedia('(forced-colors: active)').matches && getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)' ? [] : [{ rule: 'colours', text: document.title, detail: 'are not forced' }]))

const users = [...new Set(places.map(({ user }) => user))]
for (const user of users)
  test(`pages of ${user} in special conditions`, async ({ page, bank }) => {
    await openAfter(bank, user, '/', busyDay)
    for (const { code, path } of places.filter((place) => place.user === user)) {
      const name = `${code}${path === '/' ? `-${user}` : ''}`
      await bank.open(path)
      // 1280 by 900 pixels at 200 and 400 percent. The browser then lays the page out in half and a quarter of them.
      await bank.observe(name, 'zoom-200', { width: 640, height: 450 })
      await bank.observe(name, 'zoom-400', { width: 320, height: 225 }, { more: crowding })
      const spacing = await page.addStyleTag({ content: SPACING })
      await bank.observe(name, 'spacing-1280', { width: 1280, height: 900 }, { wide: true })
      await bank.observe(name, 'spacing-390', { width: 390, height: 844 }, { wide: true })
      await spacing.evaluate((style) => (style as HTMLElement).remove())
      await bank.observe(name, 'reduced-motion', { width: 1280, height: 900 }, { more: moving, picture: false })
      // The browser drops the forced colours as soon as a picture changes the size of the window, so the window is as high as the page.
      const tall = { width: 1280, height: Math.max(900, await page.evaluate(() => document.documentElement.scrollHeight)) }
      await page.setViewportSize(tall)
      await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' })
      await bank.observe(name, 'forced-colours', tall, { more: forced, whole: false })
      await page.emulateMedia({ forcedColors: 'none', colorScheme: 'dark', media: 'print' })
      // The printable width of a portrait A4 sheet.
      await bank.observe(name, 'print', { width: 718, height: 1040 }, { more: onPaper, paper: true })
      await page.emulateMedia({ media: 'screen', colorScheme: 'light' })
      await page.setViewportSize({ width: 1440, height: 900 })
      await settle(page)
    }
  })
