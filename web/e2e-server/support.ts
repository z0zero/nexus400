import { readFileSync } from 'node:fs'
import { expect, test as base, type Page } from '@playwright/test'
import { Bank, prepare, type Look, type Say } from '../e2e/support'
import { translate } from '../src/i18n/core'
import { nav } from '../src/i18n/nav.id'
import { server } from '../src/i18n/server.id'
import { transfer } from '../src/i18n/transfer.id'
import { reset } from './bank'
import { PASSWORD } from './stack'

/** The same pages behind a sign-in. A second person signs in after the first one has left, or in a browser of their own. */
export class ServerBank extends Bank {
  async fillSignIn(userId: string, password = PASSWORD): Promise<void> {
    await this.page.locator('#login-user').fill(userId)
    await this.page.locator('#login-password').fill(password)
    await this.page.locator('#login-password').press('Enter')
  }

  async signIn(userId: string, path = '/'): Promise<void> {
    await this.page.goto(`/#${path}`)
    await this.fillSignIn(userId)
    await expect(this.page.locator('#login-user')).toHaveCount(0)
    await this.settled()
  }

  async openSession(): Promise<void> {
    await this.page.getByRole('region', { name: this.say(nav, 'strip.label') }).locator('button[aria-haspopup=dialog]').first().click()
    await expect(this.page.getByRole('dialog', { name: this.say(server, 'session') })).toBeVisible()
  }

  async signOut(): Promise<void> {
    await this.openSession()
    await this.page.getByRole('dialog').getByRole('button', { name: this.say(server, 'signOut'), exact: true }).click()
    await expect(this.page.locator('#login-user')).toBeVisible()
  }

  /** Fills the web form of a transfer up to the review. */
  async reviewTransfer(from: string, to: string, amount: string): Promise<void> {
    await this.open('/transfer')
    for (const [field, value] of [['from', from], ['to', to]] as const) {
      await this.page.locator(`#transfer-web-${field}`).fill(value)
      await expect(this.page.getByRole('option')).toHaveCount(1)
      await this.page.keyboard.press('Enter')
    }
    await this.page.locator('#transfer-web-amount').fill(amount)
    await this.page.locator('#transfer-web-amount').press('Enter')
    await expect(this.post).toBeVisible()
  }

  get post() {
    return this.page.getByRole('dialog').getByRole('button', { name: this.say(transfer, 'post') })
  }

  /** Leaves, and lets somebody else sign in and open the same page. */
  override async actAs(userId: string): Promise<void> {
    const path = new URL(this.page.url()).hash.slice(1) || '/'
    await this.signOut()
    await this.signIn(userId)
    await this.open(path)
  }
}

const { errors } = JSON.parse(readFileSync(new URL('../../contracts/catalog/errors.json', import.meta.url), 'utf8')) as { errors: { symbol: string; en: string; id: string }[] }

interface Fixtures {
  say: Say
  bank: ServerBank
  /** Another browser with a session of its own. */
  another: () => Promise<ServerBank>
  /** The text of the shared catalogue for a refusal. */
  refusal: (symbol: string) => string
}

/**
 * The browser reports every answer from 400 upwards as an error of its own: the question who is signed in before anybody is,
 * a refusal, a connection that a test cuts. Everything else has to stay away, a breach of the content policy included.
 */
const unexpected = (problems: readonly string[]) => problems.filter((text) => !text.startsWith('Failed to load resource'))

export const test = base.extend<Fixtures & Look>({
  language: ['en', { option: true }],
  say: async ({ language }, provide) => provide((dictionary, key, values) => translate(dictionary, language, key, values)),
  refusal: async ({ language }, provide) => provide((symbol) => errors.find((error) => error.symbol === symbol)![language]),
  bank: async ({ page, say, language }, provide, { project }) => {
    await reset()
    const problems = await prepare(page, language)
    await provide(new ServerBank(page, say, project.name))
    expect(unexpected(problems), 'errors in the browser console').toEqual([])
  },
  another: async ({ browser, contextOptions, viewport, colorScheme, baseURL, say, language }, provide, { project }) => {
    const opened: { page: Page; problems: readonly string[] }[] = []
    await provide(async () => {
      const page = await (await browser.newContext({ ...contextOptions, viewport, colorScheme, baseURL })).newPage()
      opened.push({ page, problems: await prepare(page, language) })
      return new ServerBank(page, say, `${project.name}/other`)
    })
    for (const { page, problems } of opened) {
      await page.context().close()
      expect(unexpected(problems), 'errors in the console of the other browser').toEqual([])
    }
  },
})

export { expect }
