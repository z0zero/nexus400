import type { Page } from '@playwright/test'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { sources } from '../src/i18n/sources.id'
import { start } from '../src/i18n/start.id'
import { tours } from '../src/i18n/tours.id'
import { transfer } from '../src/i18n/transfer.id'
import { expect, test, type Say } from './support'

type TourId = 'quick' | 'banking' | 'engineering' | 'ibmi'

/** What a visitor sees and presses in the guide. */
class Guide {
  constructor(
    private readonly page: Page,
    private readonly say: Say,
    private readonly tour: TourId,
  ) {}

  get region() {
    return this.page.locator('footer').getByRole('region', { name: this.say(tours, 'guide') })
  }

  async start() {
    await this.page.getByRole('button', { name: `${this.say(start, 'start')}: ${this.say(start, this.tour)}` }).click()
  }

  /** The step that is on now, told by its title. */
  async at(step: string) {
    await expect(this.region.getByRole('heading')).toHaveText(this.say(tours, `${this.tour}.${step}.title` as 'quick.enter.title'))
  }

  async press(key: 'fill' | 'show' | 'next' | 'finish' | 'open' | 'back' | 'forward' | 'pause' | 'resume' | 'skip' | 'leave' | 'expand') {
    await this.region.getByRole('button', { name: this.say(tours, key), exact: true }).click()
  }

  async actAs(name: string) {
    await this.region.getByRole('button', { name: this.say(tours, 'act', { name }) }).click()
  }

  marked() {
    return this.page.locator('[data-tour-target]')
  }
}

/** The command of the page, in the dock. */
const command = (page: Page) => page.locator('footer [data-look=primary]:not([data-tour] *)')
const inDialog = (page: Page) => page.getByRole('dialog').locator('[data-look=primary]')

test('the first page says what this is and where to start', async ({ bank, page, say }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/#\/tours$/)
  await bank.settled()
  await expect(page.getByText(say(start, 'engine.PENDING'))).toBeVisible()
  await bank.inspect('start')
  await page.getByRole('heading', { name: say(start, 'engines') }).scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await bank.inspect('start-end')

  await page.getByRole('button', { name: say(nav, 'user.reset') }).click()
  await expect(page.getByRole('button', { name: say(common, 'cancel') })).toBeFocused()
  await page.getByRole('button', { name: say(nav, 'user.reset.confirm') }).click()
  await expect(bank.message()).toHaveText(say(nav, 'user.reset.done'))
  await page.getByRole('link', { name: say(start, 'where.daySheet') }).click()
  await expect(page.getByRole('heading', { level: 1, name: say(nav, 'daySheet') })).toBeVisible()
})

test('the quick tour is real work from start to summary', async ({ bank, page, say }) => {
  const guide = new Guide(page, say, 'quick')
  await bank.open('/tours')
  await guide.start()
  await guide.at('enter')
  await expect(guide.marked()).toHaveCount(1)
  await bank.inspect('tour-enter')
  await guide.press('show')
  await expect(page.locator('#transfer-web-from')).toBeFocused()
  if (bank.narrow) {
    // The text folds away, so that the field and its keyboard have room.
    await bank.inspect('tour-folded')
    await guide.press('expand')
  }

  await guide.press('fill')
  await guide.at('review')
  await expect(command(page)).toHaveAttribute('data-tour-target', '')
  await command(page).click()
  await guide.at('post')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('group', { name: say(tours, 'guide') })).toBeVisible()
  await expect(inDialog(page)).toHaveAttribute('data-tour-target', '')
  await bank.inspect('tour-dialog')
  // A dialog covers the guide, but F1 still finds the step.
  await page.keyboard.press('F1')
  await expect(dialog.getByRole('group', { name: say(tours, 'guide') })).toBeFocused()
  await inDialog(page).click()

  await guide.at('evidence')
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
  await bank.settled()
  await bank.inspect('tour-evidence')
  await guide.press('back')
  await guide.at('post')
  await guide.press('forward')
  await guide.press('next')

  await guide.at('terminal')
  await guide.press('open')
  await expect(guide.marked()).toHaveCount(1)
  if (bank.narrow) await page.locator('main input[value="5250"]').check()
  else await page.keyboard.press('F9')
  await guide.at('engine')
  await expect(page.locator('[data-mode]')).toHaveAttribute('data-tour-target', '')
  await bank.inspect('tour-engine')

  // A paused tour waits through a reload.
  await guide.press('pause')
  await page.reload()
  await bank.settled()
  await expect(guide.region).toContainText(say(tours, 'paused', { tour: say(start, 'quick'), step: 6, count: 6 }))
  await bank.inspect('tour-paused')
  await guide.press('resume')
  await guide.press('finish')
  await expect(page.getByRole('heading', { level: 1, name: say(start, 'quick') })).toBeVisible()
  await expect(page.getByRole('link', { name: 'NX40019' })).toBeVisible()
  await expect(guide.region).toHaveCount(0)
  await bank.inspect('tour-summary')
})

test('the quick tour needs no mouse', async ({ bank, page, say }) => {
  test.skip(bank.narrow, 'A phone has no function keys.')
  const guide = new Guide(page, say, 'quick')
  /** F1 reads the step, Tab reaches its first button, Enter presses it. */
  const takeStep = async (step: string, button: 'fill' | 'next' | 'open' | 'finish') => {
    await guide.at(step)
    // A page that has just opened takes the focus to its title once.
    await bank.settled()
    await page.keyboard.press('F1')
    await expect(guide.region.getByRole('heading')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(guide.region.getByRole('button', { name: say(tours, button), exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
  }
  await bank.open('/tours')
  await command(page).focus()
  await page.keyboard.press('Enter')
  await takeStep('enter', 'fill')
  await guide.at('review')
  await page.keyboard.press('F1')
  await expect(guide.region.getByRole('heading')).toBeFocused()
  // Pressed again it leads from the guide to the control the guide speaks of.
  await page.keyboard.press('F1')
  await expect(command(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await guide.at('post')
  await expect(page.getByRole('dialog').getByRole('group', { name: say(tours, 'guide') })).toBeVisible()
  await page.keyboard.press('F1')
  await expect(page.getByRole('dialog').getByRole('group', { name: say(tours, 'guide') })).toBeFocused()
  await page.keyboard.press('F1')
  await expect(inDialog(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await takeStep('evidence', 'next')
  await takeStep('terminal', 'open')
  await expect(page).toHaveURL(/#\/transfer$/)
  await expect(guide.marked()).toHaveCount(1)
  await page.keyboard.press('F9')
  await takeStep('engine', 'finish')
  await expect(page).toHaveURL(/#\/tours\/quick$/)
  await expect(page.getByRole('link', { name: 'NX40019' })).toBeVisible()
})

test('the tour of banking operations closes a month', async ({ bank, page, say }) => {
  test.setTimeout(120_000)
  const guide = new Guide(page, say, 'banking')
  await bank.open('/tours/banking')
  await expect(page.getByText(say(start, 'needs.ready'))).toBeVisible()
  await bank.inspect('banking-before')
  await command(page).click()
  await guide.at('large')
  await guide.press('fill')
  await guide.at('ask')
  await command(page).click()
  await bank.inspect('banking-ask')
  await inDialog(page).click()

  await guide.at('decide')
  await guide.actAs('Yusuf Hamdani')
  await expect(page.getByRole('heading', { level: 1, name: /AP\d/ })).toBeVisible()
  await bank.settled()
  await expect(guide.marked()).toHaveCount(1)
  await bank.inspect('banking-decide')
  await page.locator('main [data-look=primary]').click()
  await guide.at('entries')
  await guide.press('open')
  await bank.settled()
  await bank.inspect('banking-entries')
  await guide.press('next')

  await guide.at('till')
  // The journal still stands there, and its command is not the one of this step.
  await expect(command(page)).toBeVisible()
  if (!bank.narrow)
    for (let times = 0; times < 2; times += 1) {
      await page.keyboard.press('F1')
      await expect(guide.region.getByRole('heading')).toBeFocused()
    }
  await expect(guide.marked()).toHaveCount(0)
  await guide.actAs('Arif Setiadi')
  await expect(page.getByRole('heading', { level: 1, name: say(nav, 'tillClose') })).toBeVisible()
  await guide.press('fill')
  await expect(command(page)).toHaveAttribute('data-tour-target', '')
  await bank.inspect('banking-till')
  await command(page).click()
  await inDialog(page).click()

  await guide.at('eod')
  await guide.actAs('Wahyu Saputra')
  for (const step of ['eod', 'eom', 'sod'] as const) {
    await guide.at(step)
    if (step !== 'eod') await guide.press('open')
    await expect(command(page)).toHaveAttribute('data-tour-target', '')
    await command(page).click()
    if (step === 'eod') {
      await expect(page.getByRole('dialog').getByRole('group', { name: say(tours, 'guide') })).toBeVisible()
      await bank.inspect('banking-eod')
    }
    await inDialog(page).click()
  }
  await guide.at('prove')
  await bank.inspect('banking-opened')
  await guide.press('open')
  await expect(command(page)).toHaveAttribute('data-tour-target', '')
  await command(page).click()
  await expect(guide.region).toContainText(/RC|R\d/)
  await bank.inspect('banking-proved')
  await guide.press('finish')
  await expect(page.getByText(say(start, 'finished')).first()).toBeVisible()
  await expect(page.getByRole('link', { name: /^RC\d+$/ })).toHaveAttribute('href', /#\/reconciliation\?run=RC\d+$/)
  await bank.inspect('banking-summary')

  // The same path again needs the first day.
  await bank.open('/tours')
  await bank.open('/tours/banking')
  await expect(guide.region).toHaveCount(0)
})

test('the tour for specialists goes from the 5250 screen to its source', async ({ bank, page, say }) => {
  test.setTimeout(120_000)
  const guide = new Guide(page, say, 'ibmi')
  await bank.open('/tours')
  await guide.start()
  await guide.at('signon')
  await bank.inspect('ibmi-signon')
  await expect(guide.marked()).toHaveCount(1)
  await page.keyboard.press('Enter')
  await guide.at('option')
  await page.locator('#session-option').fill('1')
  await page.keyboard.press('Enter')
  await guide.at('post')
  await guide.press('fill')
  await expect(page.locator('#transfer-5250-amount')).not.toHaveValue('')
  await bank.inspect('ibmi-entry')
  await page.locator('#transfer-5250-amount').focus()
  await page.keyboard.press('Enter')
  await expect(command(page)).toContainText(say(transfer, 'post'))
  await page.keyboard.press('Enter')

  for (const id of ['display', 'program', 'gate', 'transfer', 'journal', 'binder', 'batch', 'status', 'own'] as const) {
    await guide.at(`source-${id}`)
    await guide.press('open')
    await expect(page.getByRole('heading', { level: 1, name: say(sources, id) })).toBeVisible()
    await expect(page.locator('main pre').first()).toBeVisible()
    if (['display', 'gate', 'status'].includes(id)) await bank.inspect(`source-${id}`)
    await guide.press(id === 'own' ? 'finish' : 'next')
  }
  await expect(page.getByRole('link', { name: 'NX40019' })).toBeVisible()
  await bank.inspect('ibmi-summary')
})

test('the engineering tour breaks copies and reads the traces', async ({ bank, page, say }) => {
  test.setTimeout(120_000)
  const guide = new Guide(page, say, 'engineering')
  await bank.open('/tours')
  await guide.start()
  await guide.at('contract')
  await guide.press('next')
  await guide.at('source-command')
  await guide.press('open')
  await expect(page.locator('main pre').first()).toBeVisible()
  await bank.inspect('source-command')
  await guide.press('next')
  for (const id of ['interruption', 'lost-reply', 'changed', 'deadlock', 'restart', 'seal'] as const) {
    await guide.at(id)
    await guide.press('open')
    await expect(command(page)).toHaveAttribute('data-tour-target', '')
    await command(page).click()
  }
  await guide.at('trace')
  await bank.inspect('engineering-trace')
  await guide.press('open')
  await guide.press('fill')
  await expect(command(page)).toHaveText(new RegExp(say(transfer, 'review')))
  await command(page).click()
  await inDialog(page).click()
  await guide.at('journal')
  await guide.press('open')
  await guide.press('next')
  await guide.at('audit')
  await guide.actAs('Dimas Prakoso')
  await expect(page.getByRole('main').getByText('NX40019').first()).toBeVisible()
  await bank.inspect('engineering-audit')
  await guide.press('next')
  await guide.at('prove')
  await guide.actAs('Wahyu Saputra')
  await expect(command(page)).toHaveAttribute('data-tour-target', '')
  await command(page).click()
  for (const id of ['rules', 'parity', 'architecture'] as const) {
    await guide.at(id)
    await guide.press('open')
    await expect(page.getByRole('heading', { level: 1, name: say(nav, id) })).toBeVisible()
    await bank.settled()
    await bank.inspect(`engineering-${id}`)
    await guide.press(id === 'architecture' ? 'finish' : 'next')
  }
  await expect(page.getByRole('link', { name: 'NX40019' })).toBeVisible()
  await bank.inspect('engineering-summary')
})

test('a tour can be left at any step', async ({ bank, page, say }) => {
  const guide = new Guide(page, say, 'engineering')
  await bank.open('/tours')
  await guide.start()
  await guide.at('contract')
  await guide.press('leave')
  await expect(bank.message()).toHaveText(say(tours, 'left'))
  await expect(guide.region).toHaveCount(0)
})

for (const width of [320, 768])
  test(`the guide fits a width of ${width} pixels`, async ({ bank, page, say }) => {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 1024 })
    const guide = new Guide(page, say, 'banking')
    await bank.open('/tours')
    await bank.inspect(`start-${width}`)
    await guide.start()
    await guide.at('large')
    await bank.inspect(`guide-${width}`)
    await guide.press('fill')
    await guide.at('ask')
    await command(page).click()
    await expect(page.getByRole('dialog').getByRole('group', { name: say(tours, 'guide') })).toBeVisible()
    await bank.inspect(`guide-dialog-${width}`)
    await inDialog(page).click()
    await guide.at('decide')
    await bank.settled()
    await bank.inspect(`guide-person-${width}`)
    await guide.press('pause')
    await bank.inspect(`guide-paused-${width}`)
    // The strip and the keys below it leave about half of the window to the page, also on the smallest phone.
    await guide.press('resume')
    const share = await page.locator('footer').evaluate((dock) => dock.getBoundingClientRect().height / window.innerHeight)
    expect(share).toBeLessThan(0.52)
  })
