import { audit } from '../src/i18n/audit.id'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { closeTill, openAfter, type History } from './history'
import { expect, test } from './support'

/** Two closed days with a posting, a replay, a refusal and an approval in them. */
function twoDays({ run }: Pick<History, 'run'>) {
  const transfer = { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '250000.00' }
  run('TELLER01', 'TRANSFER_INTERNAL', transfer)
  run('TELLER01', 'TRANSFER_INTERNAL', transfer, '5250')
  run('TELLER01', 'CASH_WITHDRAWAL', { accountNo: '001400000005', amount: '2000000.00' })
  run('TELLER01', 'TRANSFER_INTERNAL', { ...transfer, fromAccountNo: '003410000001', amount: '60000000.00' })
  run('HEADTLR01', 'APPROVE', { approvalId: 'AP1' })
  closeTill({ run })
  run('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: '2026-01-30' })
  run('OPER01', 'BATCH_RUN', { kind: 'EOM', businessDate: '2026-01-30' })
  run('OPER01', 'BATCH_RUN', { kind: 'SOD', businessDate: '2026-02-02' })
  run('CSR01', 'CIF_UPDATE', { cifNo: '0010000001', phone: 'SYN-0010000099' })
  run('OPER01', 'BATCH_RUN', { kind: 'EOD', businessDate: '2026-02-02' })
  run('OPER01', 'BATCH_RUN', { kind: 'SOD', businessDate: '2026-02-03' })
}

test('an auditor filters the trail and reads one record', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.actAs('AUDITOR01')
  await bank.choose(say(nav, 'audit'))
  await expect(page.getByRole('heading', { name: say(audit, 'none.title') })).toBeVisible()
  await bank.inspect('audit-empty')

  await openAfter(bank, 'AUDITOR01', '/audit', twoDays)
  await bank.inspect('audit')
  if (bank.narrow) await page.getByText(say(common, 'filters'), { exact: true }).click()
  await page.getByLabel(say(audit, 'filter.outcome')).selectOption('REJECTED')
  await expect(page.getByText(say(audit, 'records.count', { count: 1 }), { exact: true })).toBeVisible()
  await bank.inspect('audit-filtered')
  await (bank.narrow ? page.getByRole('button', { name: /TELLER01/ }) : page.getByRole('button', { name: say(audit, 'record', { no: 3 }) })).click()
  await expect(page.getByRole('dialog')).toContainText('NXB1106')
  await bank.inspect('audit-record')
})

test('the seal is verified in the browser and a changed copy is found', async ({ page, bank, say }) => {
  await openAfter(bank, 'AUDITOR01', '/audit/seals', twoDays)
  await page.getByRole('button', { name: say(audit, 'verify') }).click()
  await expect(bank.message()).toHaveText(say(audit, 'message.intact', { count: 2 }))
  await bank.inspect('audit-seal')
  const change = page.getByRole('button', { name: say(audit, 'try.run') })
  await page.locator('#try-rewrite').selectOption('ONE')
  await change.click()
  await expect(page.getByRole('group', { name: /2 Feb 2026/ })).toBeFocused()
  await bank.inspect('audit-seal-found')
  await page.locator('#try-rewrite').selectOption('ALL')
  await change.click()
  await expect(page.getByRole('group', { name: say(audit, 'try.missed') })).toBeFocused()
  await bank.inspect('audit-seal-missed')
})

test('a teller sees who may read the trail', async ({ page, bank, say }) => {
  await bank.open('/audit')
  await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
  await bank.inspect('audit-denied')
})
