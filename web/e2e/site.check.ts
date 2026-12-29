import AxeBuilder from '@axe-core/playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import { lab } from '../src/i18n/lab.id'
import { nav } from '../src/i18n/nav.id'
import { sources } from '../src/i18n/sources.id'
import { start } from '../src/i18n/start.id'
import { tours } from '../src/i18n/tours.id'
import { expect, test } from './support'

/** Largest first page a visitor may have to load, in compressed bytes without the headers. */
const FIRST_LOAD = 250_000

/** Everything a policy refused, and everything asked of another origin. Both have to stay empty. */
async function watch(page: Page, context: BrowserContext, origin: string) {
  const trouble: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') trouble.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => trouble.push(`error: ${error.message}`))
  context.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) trouble.push(`request: ${request.url()}`)
  })
  return trouble
}

test('every page runs under the policy and asks nobody else', async ({ page, context, bank, baseURL }) => {
  test.setTimeout(240_000)
  const trouble = await watch(page, context, baseURL!)
  await page.goto('/')
  await expect(page).toHaveURL(/#\/tours$/)
  await bank.settled()
  const seen = new Set<string>()
  for (const userId of ['TELLER01', 'OPER01', 'FINANCE01', 'AUDITOR01', 'ADMIN01']) {
    await page.evaluate((value) => sessionStorage.setItem('nexus400.user', JSON.stringify({ version: 1, value })), userId)
    await page.reload()
    await bank.settled()
    const paths = await page.locator('nav a[href^="#/"]').evaluateAll((links) => links.map((link) => link.getAttribute('href')!.slice(1)))
    for (const path of paths.length ? paths : ['/', '/transfer', '/terminal', '/batch', '/audit', '/ledger', '/admin']) {
      if (seen.has(path)) continue
      seen.add(path)
      await bank.open(path)
    }
  }
  for (const path of ['/receipt/NX40018', '/journal/NX40018', '/lab/deadlock', '/tours/ibmi', '/tours/source/gate', '/nowhere']) await bank.open(path)
  expect(seen.size).toBeGreaterThan(6)
  expect(trouble).toEqual([])
})

test('the server sends the headers of the deployment', async ({ request, page }, { project }) => {
  test.skip(project.name !== 'site-desktop', 'The answers do not depend on the screen.')
  const home = await request.get('/')
  const policy = home.headers()['content-security-policy']!
  expect(home.status()).toBe(200)
  expect(policy).toContain("default-src 'none'")
  expect(policy).toContain("connect-src 'none'")
  expect(policy).not.toMatch(/unsafe|\*|https?:|data:/)
  for (const [name, value] of Object.entries({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin' })) expect(home.headers()[name], name).toBe(value)
  expect(home.headers()['cache-control']).toContain('must-revalidate')

  const script = /src="\.\/(assets\/[^"]+\.js)"/.exec(await home.text())![1]!
  expect((await request.get(`/${script}`)).headers()['cache-control']).toBe('public, max-age=31536000, immutable')
  const worker = await request.get('/sw.js')
  expect([worker.headers()['cache-control'], worker.headers()['content-security-policy']]).toEqual(['no-cache', "default-src 'none'; connect-src 'self'"])

  for (const path of ['/journal/NX40018', '/assets/gone-12345678.js', '/%2e%2e/package.json']) expect([path, (await request.get(path)).status()]).toEqual([path, 404])
  // The policy is not only sent, it holds.
  await page.goto('/')
  const refused = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', ({ effectiveDirective }) => resolve(effectiveDirective), { once: true })
        fetch('/favicon.svg').catch(() => undefined)
      }),
  )
  expect(refused).toBe('connect-src')
})

test('the pages bring the licences of everything in them', async ({ request }, { project }) => {
  test.skip(project.name !== 'site-desktop', 'The answers do not depend on the screen.')
  const packages = await (await request.get('/licenses/packages.txt')).text()
  for (const name of ['react', 'react-dom', 'scheduler']) expect(packages).toMatch(new RegExp(`^${name} \\d`, 'm'))
  expect(packages).toContain('Copyright (c) Meta Platforms, Inc. and affiliates.')
  expect(packages).toContain('Permission is hereby granted, free of charge')
  expect(await (await request.get('/licenses/red-hat-fonts-OFL-1.1.txt')).text()).toContain('The Red Hat Project Authors')
})

test('an address that does not exist leads back to the first page', async ({ page }, { project }) => {
  const answer = await page.goto('/journal/NX40018')
  expect(answer!.status()).toBe(404)
  await expect(page.locator('h1')).toHaveCSS('font-size', '22px')
  await page.screenshot({ path: `test-results/screens/${project.name}/not-found.png` })
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.getByRole('link').first().click()
  await expect(page).toHaveURL(/\/#\/tours$/)
  await expect(page.locator('[data-page-title]')).toBeVisible()
})

test('a link into the bank opens its page', async ({ page, bank }) => {
  await page.goto('/#/journal/NX40018')
  await bank.settled()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('NX40018')
  await page.goto('/index.html?from=mail#/lab/seal')
  await bank.settled()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page).toHaveURL(/#\/lab\/seal$/)
})

test.describe('without the worker', () => {
  test.use({ serviceWorkers: 'block' })
  test('the first page is small', async ({ page, context, bank }, { project }) => {
    const sizes: { path: string; bytes: number; headers: number }[] = []
    const open: Promise<unknown>[] = []
    context.on('requestfinished', (request) => {
      open.push(request.sizes().then(({ responseBodySize, responseHeadersSize }) => sizes.push({ path: new URL(request.url()).pathname, bytes: responseBodySize, headers: responseHeadersSize })))
    })
    await page.goto('/')
    await bank.settled()
    await page.waitForLoadState('networkidle')
    await Promise.all(open)
    const files = sizes.reduce((sum, { bytes }) => sum + bytes, 0)
    // Sent in full by this server. A host with HTTP/2 repeats a header in a few bytes.
    const headers = sizes.reduce((sum, { headers }) => sum + headers, 0)
    const kind = (pattern: RegExp) => sizes.filter(({ path }) => pattern.test(path)).reduce((sum, { bytes }) => sum + bytes, 0)
    mkdirSync('test-results', { recursive: true })
    writeFileSync(
      `test-results/first-load-${project.name}.json`,
      JSON.stringify({ requests: sizes.length, files, headers, scripts: kind(/\.js$/), styles: kind(/\.css$/), fonts: kind(/\.woff2$/), largest: sizes.sort((a, b) => b.bytes - a.bytes).slice(0, 8) }, undefined, 2),
    )
    expect(files).toBeLessThan(FIRST_LOAD)
  })
})

test('the second visit needs no network', async ({ page, context, bank, say }) => {
  await page.goto('/')
  await expect(page.getByText(say(start, 'sandbox.offline.READY'))).toBeVisible({ timeout: 30_000 })
  await context.setOffline(true)
  await page.reload()
  await bank.settled()
  // Pages this visit has not opened before, with their own code.
  await bank.open('/lab/interruption')
  await page.getByRole('button', { name: say(lab, 'interruption.action') }).click()
  await expect(page.getByRole('group', { name: say(lab, 'held') })).toBeVisible()
  await bank.open('/tours/source/gate')
  await expect(page.getByRole('heading', { level: 1, name: say(sources, 'gate') })).toBeVisible()
  await expect(page.locator('main pre').first()).toBeVisible()
  // The worker does not invent a page for an address that never existed.
  await expect(page.goto('/journal/NX40018')).rejects.toThrow()
})

test('every tab is a bank of its own', async ({ page, context, bank, say }) => {
  await bank.open('/tours')
  await page.getByRole('button', { name: say(start, 'start.tour') }).click()
  await page.locator('footer').getByRole('button', { name: say(tours, 'fill') }).click()
  await page.locator('footer [data-look=primary]').last().click()
  await page.getByRole('dialog').locator('[data-look=primary]').click()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)

  const other = await context.newPage()
  await other.goto('/#/journal')
  await expect(other.getByText('NX40018').first()).toBeVisible()
  await expect(other.getByText('NX40019')).toHaveCount(0)
  await expect(other.getByRole('region', { name: say(tours, 'guide') })).toHaveCount(0)

  // A reset belongs to its tab as well.
  await other.goto('/#/tours')
  await other.getByRole('button', { name: say(nav, 'user.reset') }).click()
  await other.getByRole('button', { name: say(nav, 'user.reset.confirm') }).click()
  await expect(other.locator('[role=status][data-tone]')).toHaveText(say(nav, 'user.reset.done'))
  await page.reload()
  await bank.settled()
  await expect(page.getByRole('main').getByText('NX40019').first()).toBeVisible()
  await expect(page.getByRole('region', { name: say(tours, 'guide') })).toBeVisible()
})

test('a browser that stores nothing still has a working bank', async ({ page, bank }) => {
  await page.addInitScript(() => {
    for (const name of ['sessionStorage', 'localStorage'])
      Object.defineProperty(window, name, {
        get() {
          throw new DOMException('Storage is refused.', 'SecurityError')
        },
      })
  })
  await page.goto('/')
  await bank.settled()
  // Nothing is stored, the language of the visitor neither, so the page follows the browser, which is English here.
  await expect(page.getByText(nav.en['storage.BLOCKED'])).toBeVisible()
  await bank.inspect('storage-refused')
  await bank.open('/journal')
  await expect(page.getByText('NX40018').first()).toBeVisible()
})

test('a bank of an older version is replaced and the visitor is told', async ({ page, bank, say }) => {
  await page.goto('/')
  await bank.settled()
  await page.evaluate(() => sessionStorage.setItem('nexus400.snapshot', JSON.stringify({ version: 0, value: { journals: [] } })))
  await page.reload()
  await expect(page.getByText(say(nav, 'storage.dropped'), { exact: true })).toBeVisible()
  await bank.settled()
  await bank.inspect('older-version')
  await expect(page.getByText(say(start, 'engine.PENDING'))).toBeVisible()
})
