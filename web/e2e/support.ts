import AxeBuilder from '@axe-core/playwright'
import { expect, test as base, type Page } from '@playwright/test'
import { translate, type Dictionary, type Language, type Values } from '../src/i18n/core'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { settle } from './quality/looks'
import { Matrix, type Observation } from './quality/matrix'

export interface Look {
  /** Interface language of the run. Tests read their words from the same dictionaries as the pages. */
  language: Language
  /** Shows every inspected state in all widths and themes. Only the quality run sets it, see e2e/quality/README.md. */
  everyLook: boolean
}

/** The words of a sentence before the roles it names. */
export const beforeRoles = (sentence: string): string => sentence.split('{roles}')[0]!.trim()

export type Say = <Key extends string>(dictionary: Dictionary<Key>, key: Key, values?: Values) => string

interface Fixtures {
  say: Say
  bank: Bank
}

/** Actions a person can take on any page, with keyboard and pointer paths that suit the width. */
export class Bank {
  private step = 0
  constructor(
    readonly page: Page,
    protected readonly say: Say,
    private readonly project: string,
    private readonly matrix?: Matrix,
  ) {}

  get narrow(): boolean {
    return (this.page.viewportSize()?.width ?? 0) <= 720
  }

  async open(path: string): Promise<void> {
    await this.page.goto(`/#${path}`)
    await this.settled()
  }

  async settled(): Promise<void> {
    // The address changes first. For a moment the title of the page before it is still there.
    await settle(this.page)
    await expect(this.page.locator('[data-page-title]')).toBeVisible()
    await expect(this.page.getByText(this.say(common, 'loading.title'), { exact: true })).toHaveCount(0)
  }

  /** Below 1000 pixels the numbered menu opens from a button. */
  async choose(title: string): Promise<void> {
    if ((this.page.viewportSize()?.width ?? 0) <= 999) await this.page.getByRole('button', { name: this.say(nav, 'menu.open') }).click()
    await this.page.getByRole('navigation').getByRole('link', { name: title }).click()
    await expect(this.page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await this.settled()
  }

  /** Function keys are pressed on a desktop and tapped in the legend on a phone. */
  async functionKey(key: string): Promise<void> {
    if (!this.narrow) return this.page.keyboard.press(key)
    await this.page.getByRole('button', { name: this.say(common, 'key.more'), exact: true }).click()
    await this.page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${key}\\b`) }).click()
  }

  /**
   * The button of the person at work, found by what it does, the last sentence of its label. The strip has it only once the bank
   * has named that person, but its other buttons before.
   */
  protected personButton(label: string) {
    return this.page.getByRole('region', { name: this.say(nav, 'strip.label') }).getByRole('button', { name: label.split('. ').at(-1) })
  }

  /** Switches the demo user, for work that needs a second person. */
  async actAs(userId: string): Promise<void> {
    await this.personButton(this.say(nav, 'strip.user')).click()
    await this.page.getByRole('dialog').getByRole('button', { name: new RegExp(`\\b${userId}\\b`) }).click()
    await expect(this.page.getByRole('dialog')).toHaveCount(0)
  }

  /** What the demo network does with the next command, set before the page reads it. */
  async breakNetwork(condition: 'LOSE_REPLY' | 'OFFLINE'): Promise<void> {
    await this.page.evaluate((value) => sessionStorage.setItem('nexus400.network', JSON.stringify({ version: 1, value })), condition)
    await this.page.reload()
    await this.settled()
  }

  message() {
    return this.page.locator('[role=status][data-tone]')
  }

  /** Looks at the page once under a special condition. Only the quality run has these. */
  async observe(name: string, look: string, size: { width: number; height: number }, options?: Observation): Promise<void> {
    if (!this.matrix) throw new Error('observe belongs to the quality run')
    await this.matrix.observe(name, look, size, options)
  }

  /** Screenshot for the visual review, plus the checks every view has to pass. */
  async inspect(name: string): Promise<void> {
    if (this.matrix) return this.matrix.visit(name)
    this.step += 1
    await this.page.evaluate(() => document.fonts.ready)
    await this.page.screenshot({ path: `test-results/screens/${this.project}/${String(this.step).padStart(2, '0')}-${name}.png` })
    const wider = await this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(wider, `${name} scrolls sideways`).toBeLessThanOrEqual(0)
    const axe = new AxeBuilder({ page: this.page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    // Behind a modal dialog the page and its level one heading are inert, so axe cannot see the heading.
    if (await this.page.locator('dialog[open]').count()) axe.disableRules('page-has-heading-one')
    const { violations } = await axe.analyze()
    expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target, failureSummary }) => `${target.join(' ')} ${failureSummary ?? ''}`).join(' | ')}`)).toEqual([])
  }
}

/** Sets the language of a new page and collects what its console reports as an error. */
export async function prepare(page: Page, language: Language): Promise<readonly string[]> {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (entry) => entry.type() === 'error' && problems.push(entry.text()))
  await page.addInitScript((value) => localStorage.setItem('nexus400.language', JSON.stringify({ version: 1, value })), language)
  return problems
}

export const test = base.extend<Fixtures & Look>({
  language: ['en', { option: true }],
  everyLook: [false, { option: true }],
  say: async ({ language }, provide) => provide((dictionary, key, values) => translate(dictionary, language, key, values)),
  bank: async ({ page, say, language, everyLook }, provide, testInfo) => {
    const problems = await prepare(page, language)
    const matrix = everyLook ? new Matrix(page, testInfo, language) : undefined
    await provide(new Bank(page, say, testInfo.project.name, matrix))
    await matrix?.close(problems)
    expect(problems, 'errors in the browser console').toEqual([])
  },
})

export { expect }
