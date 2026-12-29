import { readdirSync } from 'node:fs'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { expect, test } from './support'

/** Pages by the person who works with them. Two of them open a form that holds long labels. */
const PAGES: Readonly<Record<string, readonly string[]>> = {
  TELLER01: ['/', '/tours', '/tours/quick', '/tours/banking', '/tours/source/gate', '/tours/source/status', '/transfer', '/till', '/till/deposit', '/till/close', '/accounts', '/accounts/001400000001', '/accounts/001400000001/statement', '/payments', '/payments/transfer', '/payments/channels', '/deposits', '/deposits/new', '/deposits/001500000001', '/loans', '/loans/001700000001', '/fx', '/fx/deal', '/journal', '/terminal'],
  CSR01: ['/customers', '/customers/0010000001', '/customers/new', '/accounts/open?cif=0010000001'],
  LOANOFC01: ['/loans/new'],
  BACKOFC01: ['/approvals', '/payments/orders', '/payments/incoming', '/payments/payroll', '/reconciliation', '/risk'],
  FINANCE01: ['/ledger', '/ledger/2010', '/ledger/entry', '/ledger/snapshots', '/reports', '/reports/balance-sheet', '/reports/income-statement', '/reports/cash', '/reports/branch', '/reports/ageing', '/reports/day', '/fx/rate'],
  OPER01: ['/batch', '/activity'],
  AUDITOR01: [
    '/audit', '/audit/seals', '/lab',
    '/rules', '/rules/POST-FXD', '/rules/CTL-AUTHORITY?view=developer', '/architecture?flow=external', '/architecture/decisions/0007',
    '/parity', '/parity?view=measured', '/parity?view=native', '/parity?view=files', '/parity/SC-012-month-end', '/parity/SC-008-manual-gl-journal?part=journals',
  ],
  ADMIN01: ['/admin'],
}

for (const width of [320, 768, 1024])
  test(`every page fits a width of ${width} pixels`, async ({ page, bank, say }, { project }) => {
    test.setTimeout(480_000)
    await page.setViewportSize({ width, height: width === 320 ? 740 : 900 })
    await bank.open('/')
    const problems: string[] = []
    for (const [userId, paths] of Object.entries(PAGES)) {
      await page.evaluate((value) => sessionStorage.setItem('nexus400.user', JSON.stringify({ version: 1, value })), userId)
      await page.reload()
      await bank.settled()
      for (const path of paths) {
        await bank.open(path)
        await page.screenshot({ path: `test-results/screens/widths/${project.name}-${width}${path.replace(/[/?=]/g, '-')}.png`, fullPage: true })
        // A page that is refused or missing would fit any width.
        for (const heading of [say(common, 'denied.title'), say(nav, 'missing.title')]) if (await page.getByRole('heading', { name: heading, exact: true }).count()) problems.push(`${path}: ${heading}`)
        problems.push(
          ...(await page.evaluate(() => {
            const found: string[] = []
            const root = document.documentElement
            if (root.scrollWidth > root.clientWidth) found.push(`the page is ${root.scrollWidth} wide`)
            for (const table of document.querySelectorAll('table')) {
              const frame = table.parentElement!
              if (table.getBoundingClientRect().right > frame.getBoundingClientRect().right + 1 && frame.tabIndex !== 0) found.push(`the table "${table.caption?.textContent ?? ''}" is cut off`)
            }
            // A row that opens with a click needs a link or a button for the keyboard.
            for (const row of document.querySelectorAll('tr[class*=openable]')) if (!row.querySelector('a, button')) found.push(`the row "${row.textContent.trim().slice(0, 40)}" opens with the mouse only`)
            // A field or a button that stands outside its sheet.
            const edge = document.querySelector('[data-page-title]')!.closest('header')!.getBoundingClientRect().right
            for (const field of document.querySelectorAll('main :is(input, select, textarea, button):not(.visually-hidden)')) if (field.getBoundingClientRect().right > edge + 1) found.push(`a field ends ${Math.round(field.getBoundingClientRect().right - edge)} pixels outside the sheet`)
            // A word that is longer than its box is drawn over its neighbour.
            for (const box of document.querySelectorAll(':is(button, th, dt, dd, label, h1, h2, h3):not(.visually-hidden)')) if (box.scrollWidth > box.clientWidth + 1 && box.clientWidth > 1 && getComputedStyle(box).display !== 'inline') found.push(`"${box.textContent.trim().slice(0, 40)}" needs ${box.scrollWidth} and has ${box.clientWidth} pixels`)
            return found
          })).map((problem) => `${path}: ${problem}`),
        )
      }
    }
    expect(problems).toEqual([])
  })

const SCENARIOS = readdirSync(new URL('../../contracts/fixtures/expected/', import.meta.url)).map((file) => file.replace(/\.json$/, ''))

/** Words below an element that are broken although they fit on a line, that leave it, or that stand on another word. The open part is an element of its own. */
const spoiltWords = (name: 'main' | '[role=tabpanel]') => {
  const panel = document.querySelector(name)!
  const apart = name === 'main' ? '.visually-hidden, svg, [role=tabpanel]' : '.visually-hidden, svg'
  const { left, right } = panel.getBoundingClientRect()
  const found: string[] = []
  const placed: { word: string; box: DOMRect }[] = []
  const texts = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode as Text
    if (text.parentElement!.closest(apart)) continue
    // A line may end behind a hyphen or a slash, so these end a word as well.
    for (const { 0: word, index } of text.data.matchAll(/[^\s\u2011/-]+[\u2011/-]?/g)) {
      const range = document.createRange()
      range.setStart(text, index)
      range.setEnd(text, index + word.length)
      const boxes = [...range.getClientRects()].filter(({ width }) => width > 0)
      const needs = boxes.reduce((sum, { width }) => sum + width, 0)
      if (boxes.length > 1 && needs < right - left - 48) found.push(`"${word}" is broken`)
      for (const box of boxes) {
        if (box.left < left || box.right > right + 1) found.push(`"${word}" leaves its place`)
        const under = placed.find((other) => Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 1 && Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top) > 6)
        if (under) found.push(`"${word}" stands on "${under.word}"`)
        placed.push({ word, box })
      }
    }
  }
  return found
}

test('every part of every scenario can be read on a phone', async ({ page, bank }) => {
  test.setTimeout(480_000)
  const problems: string[] = []
  for (const scenario of SCENARIOS) {
    await bank.open(`/parity/${scenario}`)
    const change = page.locator('#parity-change')
    await expect(change, `The recorded run of ${scenario} belongs to an older document. Record it again with tools/parity/run.mjs.`).toBeVisible()
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 })
      // The words of a changed value are the same at every width, so the narrowest is enough.
      for (const option of width === 320 ? await change.locator('option').all() : []) {
        const name = (await option.textContent())!
        await change.selectOption((await option.getAttribute('value'))!)
        problems.push(...(await page.evaluate(spoiltWords, 'main' as const)).map((problem) => `${scenario} at ${width}, ${name}: ${problem}`))
      }
      await change.selectOption('')
      for (const tab of await page.getByRole('tab').all()) {
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true')
        const part = await tab.textContent()
        problems.push(...(await page.evaluate(spoiltWords, '[role=tabpanel]' as const)).map((problem) => `${scenario} at ${width}, ${part}: ${problem}`))
      }
    }
  }
  expect(problems).toEqual([])
})
