import { server } from '../src/i18n/server.id'
import { WEB } from './stack'
import { expect, test } from './support'

const guess = () => fetch(`${WEB}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: 'TELLER01', password: 'guessed' }) })

/** Whoever signs in next would have to wait as well, so the name of this file puts it at the end of a run. */
test('too many attempts have to wait', async ({ page, bank, say }, { project }) => {
  test.skip(project.name !== 'server-phone', 'The other size would have to wait.')
  await page.goto('/')
  await page.locator('#login-user').fill('TELLER01')
  await page.locator('#login-password').fill('guessed')
  const guesses = Array.from({ length: 30 }, guess)
  // One more attempt is allowed every two seconds. The first refusal comes long before the server has checked the passwords it was given.
  await Promise.any(guesses.map(async (each) => expect((await each).status).toBe(429)))
  await page.locator('#login-password').press('Enter')
  await expect(bank.message()).toHaveText(say(server, 'throttled'))
  await bank.inspect('sign-in-throttled')
  await Promise.all(guesses)
})
