import { common } from '../src/i18n/common.id'
import { server } from '../src/i18n/server.id'
import { forgetSessions, send } from './bank'
import { replaceServer, WEB } from './stack'
import { expect, test } from './support'

/** A server for the IBM i without an IBM i, the only native state that can be shown here. Native verification pending. */
test('a native server without its IBM i is named, and no other engine takes over', async ({ page, bank, say, refusal }) => {
  test.setTimeout(300_000)
  await bank.signIn('TELLER01', '/journal')
  // A name that no resolver knows, so the server looks for an IBM i and finds none.
  const back = await replaceServer({ NEXUS_ENGINE: 'native', NEXUS_NATIVE_HOST: 'ibmi.invalid', NEXUS_NATIVE_USER: 'NOBODY', NEXUS_NATIVE_PASSWORD: 'none' })
  const onlyNative = async () => {
    await expect(page.locator('[data-mode=NATIVE]').first()).toHaveText(say(common, 'mode.NATIVE'))
    await expect(page.locator('[data-mode=SIMULATION], [data-mode=REFERENCE]')).toHaveCount(0)
  }
  try {
    // The session of the reference server means nothing to the other engine, and neither do its books.
    await bank.functionKey('F5')
    await expect(page.getByText(say(server, 'ended.ENGINE'), { exact: true })).toBeVisible()
    await onlyNative()
    await bank.inspect('native-instead')
    await bank.fillSignIn('TELLER01')
    await expect(page.getByText(say(server, 'native.UNREACHABLE'))).toBeVisible()
    await expect(page.getByText(say(server, 'native.pending'))).toBeVisible()
    // The page behind the notice has asked as well, and says why it is empty.
    await expect(page.getByRole('main').getByText(refusal('NATIVE_UNAVAILABLE')).first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText(/^NX4\d+$/)).toHaveCount(0)
    await onlyNative()
    await bank.inspect('native-away')
    // This server has no port of its own on the host.
    forgetSessions(WEB)
    const refused = await send('TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1.00' })
    expect(refused).toMatchObject({ status: 'FAILED', executionMode: 'NATIVE', error: { symbol: 'NATIVE_UNAVAILABLE' } })
  } finally {
    back()
    forgetSessions()
  }
})
