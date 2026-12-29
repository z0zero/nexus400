import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { server } from '../src/i18n/server.id'
import { forgetSessions } from './bank'
import { compose, start } from './stack'
import { expect, test } from './support'

/** The server signs sessions with a key of its own that ends with it, so a restart ends every session. */
function restartServer(): void {
  compose('restart', 'server')
  start('server')
  forgetSessions()
}

test('a person signs in, sees who they are and signs out', async ({ page, bank, say }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: say(server, 'title') })).toBeVisible()
  await expect(page.locator('[data-mode=REFERENCE]').first()).toHaveText(say(common, 'mode.REFERENCE'))
  await bank.inspect('sign-in')
  await page.getByRole('button', { name: say(server, 'submit') }).click()
  await expect(page.locator('#login-user')).toHaveAttribute('aria-invalid', 'true')
  await bank.inspect('sign-in-empty')

  await page.getByRole('button', { name: /\bTELLER01\b/ }).click()
  await expect(page.locator('#login-password')).toBeFocused()
  await page.locator('#login-password').fill('not the password')
  await page.locator('#login-password').press('Enter')
  await expect(bank.message()).toHaveText(say(server, 'failed'))
  await expect(page.locator('#login-password')).toBeFocused()
  await expect(page.locator('#login-password')).toHaveValue('')
  await bank.inspect('sign-in-refused')

  await bank.fillSignIn('teller01')
  await expect(page.getByRole('heading', { level: 1, name: say(nav, 'daySheet') })).toBeVisible()
  await bank.openSession()
  await expect(page.getByRole('dialog')).toContainText('PostgreSQL 17')
  await bank.inspect('session')
  await page.keyboard.press('Escape')

  // A reload keeps the session of this tab. Signing out ends it here.
  await page.reload()
  await bank.settled()
  await bank.signOut()
  await page.reload()
  await expect(page.locator('#login-user')).toBeVisible()
  await bank.inspect('signed-out')
})

test('the image brings the licences of the packages in the pages', async ({ request }, { project }) => {
  test.skip(project.name !== 'server-desktop', 'The answers do not depend on the screen.')
  const packages = await request.get('/licenses/packages.txt')
  expect(packages.headers()['content-type']).toContain('text/plain')
  expect(await packages.text()).toMatch(/^react \S+\nreact-dom \S+\nscheduler \S+\n\nMIT License\n\nCopyright \(c\) Meta Platforms/m)
})

test('a session that ends keeps the work for the same person and hides it from the next one', async ({ page, bank, say }) => {
  test.setTimeout(240_000)
  await bank.signIn('TELLER01', '/transfer')
  await page.locator('#transfer-web-amount').fill('750000')
  restartServer()
  await bank.functionKey('F5')
  await expect(page.getByText(say(server, 'ended.EXPIRED'))).toBeVisible()
  await expect(page.locator('#transfer-web-amount')).toBeHidden()
  await expect(page.locator('#login-user')).toHaveValue('TELLER01')
  await expect(page.locator('#login-password')).toBeFocused()
  await bank.inspect('session-ended')
  await bank.fillSignIn('TELLER01')
  await expect(page.locator('#transfer-web-amount')).toHaveValue('750.000')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await bank.inspect('session-resumed')

  restartServer()
  await bank.functionKey('F5')
  await expect(page.getByText(say(server, 'ended.EXPIRED'))).toBeVisible()
  await bank.fillSignIn('TELLER02')
  await expect(page.getByRole('heading', { level: 1, name: say(nav, 'daySheet') })).toBeVisible()
  await bank.open('/transfer')
  await expect(page.locator('#transfer-web-amount')).toHaveValue('')
})

test('a server that is away is named, and nothing takes its place', async ({ page, bank, say }) => {
  test.setTimeout(240_000)
  compose('stop', 'server')
  try {
    await page.goto('/')
    await expect(page.getByText(say(server, 'engine.silent.body'))).toBeVisible()
    await expect(page.locator('[data-mode]')).toHaveCount(0)
    await bank.inspect('server-away')
    await bank.fillSignIn('TELLER01')
    await expect(bank.message()).toHaveText(say(server, 'silent'))
  } finally {
    start('server')
    forgetSessions()
  }
  await page.getByRole('button', { name: say(server, 'engine.again') }).click()
  await expect(page.locator('[data-mode=REFERENCE]').first()).toBeVisible()
  await bank.fillSignIn('TELLER01')
  await expect(page.getByRole('heading', { level: 1, name: say(nav, 'daySheet') })).toBeVisible()
})
