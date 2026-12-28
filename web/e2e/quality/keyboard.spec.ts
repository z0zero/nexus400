import type { Page } from '@playwright/test'
import { openAfter } from '../history'
import { test } from '../support'
import type { Finding } from './audit'
import { busyDay, placesOf } from './places'

const { places } = await placesOf()

interface Stop {
  id: number
  name: string
  ring: boolean
  covered: boolean
}

/** The element with the focus: its number, whether a ring marks it, and whether something fixed lies on all of it. */
const stopOf = (page: Page): Promise<Stop | undefined> =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    if (!element || element === document.body) return undefined
    const numbers = ((window as unknown as { stops?: Map<Element, number> }).stops ??= new Map<Element, number>())
    if (!numbers.has(element)) numbers.set(element, numbers.size)
    // A hidden radio button or checkbox may hand its ring to the label that a person sees.
    const marked = [element, ...(element.matches('input') && element.closest('label') ? [element.closest('label')!, ...element.closest('label')!.querySelectorAll('*')] : [])]
    const outlined = ({ outlineStyle, outlineWidth, outlineColor, content }: CSSStyleDeclaration, pseudo = false) =>
      !(pseudo && content === 'none') && outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2 && !/rgba\(.*, 0\)|transparent/.test(outlineColor)
    // A link that covers its whole row has the ring on the part that covers it. A shape of a drawing changes its line instead.
    const lines = (window as unknown as { lines?: Map<Element, string> }).lines
    const ring =
      marked.some((at) => outlined(getComputedStyle(at)) || ['::before', '::after'].some((part) => outlined(getComputedStyle(at, part), true))) ||
      [...element.querySelectorAll('rect, path, circle')].some((shape) => {
        const { stroke, strokeWidth } = getComputedStyle(shape)
        return parseFloat(strokeWidth) >= 2 && lines?.get(shape) !== `${stroke} ${strokeWidth}`
      })
    const box = element.getBoundingClientRect()
    const points = [0.1, 0.5, 0.9].flatMap((x) => [0.15, 0.5, 0.85].map((y) => [box.left + box.width * x, box.top + box.height * y] as const))
    const seen = points.some(([x, y]) => {
      const top = document.elementFromPoint(x, y)
      return top !== null && (element.contains(top) || top.contains(element) || element.closest('label')?.contains(top) === true)
    })
    return { id: numbers.get(element)!, name: `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent ?? element.id).trim().replace(/\s+/g, ' ').slice(0, 40)}"`, ring, covered: !seen }
  })

/** Presses Tab until the page starts again. */
async function walk(page: Page): Promise<Finding[]> {
  const found: Finding[] = []
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    ;(window as unknown as { stops?: unknown }).stops = undefined
    ;(window as unknown as { lines?: Map<Element, string> }).lines = new Map(
      [...document.querySelectorAll('svg a rect, svg a path, svg a circle')].map((shape) => {
        const { stroke, strokeWidth } = getComputedStyle(shape)
        return [shape, `${stroke} ${strokeWidth}`]
      }),
    )
    scrollTo(0, 0)
  })
  const visited = new Set<number>()
  let last: number | undefined
  for (let press = 0; press < 400; press += 1) {
    await page.keyboard.press('Tab')
    const stop = await stopOf(page)
    if (!stop) {
      if (visited.size) return found
      continue
    }
    // Day, month and year of a date field are three stops of one control.
    if (stop.id === last) continue
    last = stop.id
    if (visited.has(stop.id)) return stop.id === 0 ? found : [...found, { rule: 'focus', text: stop.name, detail: 'gets the focus twice before the page ends' }]
    visited.add(stop.id)
    if (!stop.ring) found.push({ rule: 'focus', text: stop.name, detail: 'shows no focus ring' })
    if (stop.covered) found.push({ rule: 'focus', text: stop.name, detail: 'is covered while it has the focus' })
  }
  return [...found, { rule: 'focus', text: page.url(), detail: 'has more than 400 stops' }]
}

const users = [...new Set(places.map(({ user }) => user))]
for (const user of users)
  test(`pages of ${user} with the keyboard`, async ({ bank, language }) => {
    test.skip(language === 'id', 'the way through a page does not depend on its language')
    await openAfter(bank, user, '/', busyDay)
    for (const { code, path } of places.filter((place) => place.user === user)) {
      await bank.open(path)
      for (const [look, size] of [['keyboard-1440', { width: 1440, height: 900 }], ['keyboard-390', { width: 390, height: 844 }], ['keyboard-zoom-400', { width: 320, height: 225 }]] as const)
        await bank.observe(`${code}${path === '/' ? `-${user}` : ''}`, look, size, { more: walk, layout: false, picture: false })
    }
  })
