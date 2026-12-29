#!/usr/bin/env node
/**
 * Takes the pictures of README.md from the built static site.
 *
 * Usage, after npm ci and npm run build:site in web: node tools/docs/pictures.mjs
 *
 * Needs the Chromium of Playwright. Writes docs/images. Look at the result before you commit it.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const at = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))
const { chromium } = createRequire(at('web/package.json'))('@playwright/test')
const PORT = 4510

/** Small windows, because the pictures are shown at about 830 pixels and their words have to stay readable. */
const WINDOW = { viewport: { width: 1180, height: 750 }, deviceScaleFactor: 1.5, colorScheme: 'light', reducedMotion: 'reduce' }

/** Fills the transfer that the quick tour of the demo uses as well. */
async function enterTransfer(page) {
  await page.goto(`http://127.0.0.1:${PORT}/#/transfer`)
  await page.locator('#transfer-web-from').fill('Dina')
  await page.keyboard.press('Enter')
  await page.locator('#transfer-web-to').fill('Raka')
  await page.keyboard.press('Enter')
  await page.locator('#transfer-web-amount').fill('500000')
}

/** The browser itself writes WebP, so no further program is needed. */
async function save(browser, page, name) {
  await page.evaluate(() => document.fonts.ready)
  const png = (await page.screenshot()).toString('base64')
  const canvas = await browser.newPage()
  const webp = await canvas.evaluate(async (source) => {
    const image = new Image()
    image.src = `data:image/png;base64,${source}`
    await image.decode()
    const area = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
    area.getContext('2d').drawImage(image, 0, 0)
    return area.toDataURL('image/webp', 0.9).split(',')[1]
  }, png)
  await canvas.close()
  writeFileSync(at(`docs/images/${name}.webp`), Buffer.from(webp, 'base64'))
  console.log(`docs/images/${name}.webp, ${Math.round((webp.length * 3) / 4 / 1000)} kB`)
}

const site = spawn(process.execPath, [at('tools/site/serve.mjs'), '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] })
const browser = await chromium.launch()
try {
  await once(site.stdout, 'data')
  const page = await browser.newPage(WINDOW)
  await enterTransfer(page)
  await save(browser, page, 'transfer-web')
  await page.keyboard.press('F9')
  await page.locator('#transfer-5250-amount').waitFor()
  await save(browser, page, 'transfer-5250')
  await page.close()
  // Each in a tab of its own, because a page that is reached from another one puts a frame around its heading.
  const parity = await browser.newPage(WINDOW)
  await parity.goto(`http://127.0.0.1:${PORT}/#/parity`)
  await parity.getByRole('button', { name: 'Native IBM i' }).waitFor()
  await save(browser, parity, 'parity')
  const rule = await browser.newPage(WINDOW)
  await rule.goto(`http://127.0.0.1:${PORT}/#/rules/POST-WDL?view=developer`)
  await rule.getByText('nxCashWithdraw', { exact: true }).waitFor()
  await save(browser, rule, 'rule')
} finally {
  await browser.close()
  site.kill()
}
