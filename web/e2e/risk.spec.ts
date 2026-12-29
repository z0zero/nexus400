import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { risk } from '../src/i18n/risk.id'
import { openAfter, type History } from './history'
import { expect, test } from './support'

/** One flag of the amount kind, one that adds up cash and one that counts debits. */
function threeFlags({ run }: Pick<History, 'run'>) {
  run('SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, 'MOBILE')
  run('TELLER21', 'TILL_OPEN', { amount: '10000000.00' })
  for (let count = 0; count < 10; count += 1) run('TELLER21', 'CASH_DEPOSIT', { accountNo: '002400000001', amount: '50000000.00' })
  for (let count = 0; count < 8; count += 1) run('SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '10000.00' }, 'MOBILE')
}

test('the back office reads why a flag was raised and decides on it', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.actAs('BACKOFC01')
  await bank.choose(say(nav, 'risk'))
  await expect(page.getByRole('heading', { name: say(risk, 'flags.none') })).toBeVisible()
  await bank.inspect('risk-none')

  await openAfter(bank, 'BACKOFC01', '/risk', threeFlags)
  await expect(bank.message()).toHaveText(say(risk, 'message', { count: 3 }))
  await bank.inspect('risk')
  await (bank.narrow ? page.getByRole('button', { name: /RF2/ }) : page.getByRole('link', { name: 'RF2' })).click()
  await expect(page.getByText(say(risk, 'evidence.count', { count: 10 }), { exact: true })).toBeVisible()
  await bank.inspect('risk-flag')

  const record = page.getByRole('button', { name: say(risk, 'decision.record') })
  await record.click()
  await expect(page.getByText(say(risk, 'decision.choose.empty'))).toBeVisible()
  await bank.inspect('risk-incomplete')
  await page.getByRole('radio', { name: new RegExp(say(risk, 'decision.ESCALATED')) }).check()
  await page.locator('#risk-note').fill('Ten deposits of the same size within one morning')
  await record.click()
  await expect(bank.message()).toHaveText(say(risk, 'message.ESCALATED'))
  await bank.inspect('risk-decided')
})

test('a branch manager reads a flag and a teller cannot', async ({ page, bank, say }) => {
  await openAfter(bank, 'BRMGR01', '/risk/RF1', threeFlags)
  await expect(page.getByText(say(risk, 'decision.denied'))).toBeVisible()
  await bank.inspect('risk-read-only')
  await bank.actAs('TELLER01')
  await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
})
