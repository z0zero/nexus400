import { common } from '../src/i18n/common.id'
import { posting } from '../src/i18n/posting.id'
import { reconciliation } from '../src/i18n/reconciliation.id'
import { alterBalance, closeDays, must } from '../test/support/history'
import { openAfter } from './history'
import { beforeRoles, expect, test } from './support'

const DINA = '001400000001'

test('back office runs the checks and reads both sides of one', async ({ page, bank, say }) => {
  await bank.open('/reconciliation')
  await expect(page.getByRole('heading', { name: say(common, 'denied.title') })).toBeVisible()
  await bank.actAs('BACKOFC01')
  await bank.open('/reconciliation')
  await expect(page.getByRole('heading', { name: say(reconciliation, 'checks.empty') })).toBeVisible()
  await bank.inspect('recon-none')
  await page.getByRole('button', { name: say(reconciliation, 'run') }).click()
  await expect(bank.message()).toContainText(say(reconciliation, 'result.PASS', { count: 8 }))
  await bank.inspect('recon-pass')
  await page.getByRole('button', { name: say(reconciliation, 'open.check', { check: say(reconciliation, 'check.TILL') }) }).click()
  const dialog = page.getByRole('dialog', { name: say(reconciliation, 'check.TILL') })
  await expect(dialog.getByText(beforeRoles(say(reconciliation, 'check.hidden.right')))).toBeVisible()
  await bank.inspect('recon-check-one-side')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('finance sees both sides and earlier runs', async ({ page, bank, say }) => {
  await openAfter(bank, 'FINANCE01', '/reconciliation', async ({ client }) => {
    client.demo!.actAs('OPER01')
    await must(client, 'RECONCILE', {})
    client.demo!.actAs('TELLER01')
    await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '002400000001', amount: '500000.00' })
    await closeDays(client, 1)
    client.demo!.actAs('OPER01')
    await must(client, 'RECONCILE', {})
  })
  for (const check of ['SUBLEDGER', 'INTERBRANCH', 'LOAN_INTEREST'] as const) {
    await page.getByRole('button', { name: say(reconciliation, 'open.check', { check: say(reconciliation, `check.${check}`) }) }).click()
    const dialog = page.getByRole('dialog', { name: say(reconciliation, `check.${check}`) })
    // Both sides stand in a table, or below one another on a phone.
    await expect(dialog.getByRole('table').or(dialog.getByRole('list'))).toBeVisible()
    if (check !== 'LOAN_INTEREST') await expect(dialog.getByText(say(reconciliation, 'check.now.ok'))).toBeVisible()
    await bank.inspect(`recon-check-${check.toLowerCase()}`)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  await page.getByText('RC1', { exact: true }).locator('visible=true').click()
  await expect(page.getByRole('heading', { name: say(reconciliation, 'run.old') })).toBeVisible()
  await page.getByRole('heading', { name: say(reconciliation, 'runs') }).scrollIntoViewIfNeeded()
  await bank.inspect('recon-runs')
  await page.getByRole('button', { name: say(reconciliation, 'runs.latest') }).click()
  await expect(page.getByRole('heading', { name: say(reconciliation, 'run.old') })).toHaveCount(0)
})

test('a failed check opens an exception that is closed with a reason', async ({ page, bank, say }) => {
  await openAfter(bank, 'BACKOFC01', '/reconciliation', async ({ client, engine }) => {
    await must(client, 'TILL_CLOSE', { countedAmount: '99950000.00' })
    alterBalance(engine, DINA, '12500007.00')
    client.demo!.actAs('BACKOFC01')
    await must(client, 'RECONCILE', {})
  })
  await expect(bank.message()).toContainText(say(reconciliation, 'result.FAIL', { count: 1 }))
  await bank.inspect('recon-fail')
  await page.getByRole('button', { name: say(reconciliation, 'open.check', { check: say(reconciliation, 'check.SUBLEDGER') }) }).click()
  await expect(page.getByRole('dialog').getByText(say(reconciliation, 'fix.SUBLEDGER'))).toBeVisible()
  await bank.settled()
  await bank.inspect('recon-check-failed')
  await page.keyboard.press('Escape')
  await page.getByText('EX1', { exact: true }).locator('visible=true').click()
  const dialog = page.getByRole('dialog', { name: say(reconciliation, 'exc.title', { id: 'EX1' }) })
  await dialog.getByRole('button', { name: say(reconciliation, 'exc.resolve') }).click()
  await expect(dialog.getByText(say(posting, 'reason.empty'))).toBeVisible()
  await bank.inspect('recon-exception-reason')
  await dialog.locator('#exception-note').fill('Selisih 50.000 diganti oleh teller')
  await dialog.getByRole('button', { name: say(reconciliation, 'exc.resolve') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(bank.message()).toHaveText(say(reconciliation, 'exc.done', { id: 'EX1' }))
  await page.getByRole('radio', { name: say(reconciliation, 'exceptions.resolved') }).click()
  await page.getByText('EX1', { exact: true }).locator('visible=true').click()
  await expect(page.getByRole('dialog').getByText('Selisih 50.000 diganti oleh teller')).toBeVisible()
  await bank.inspect('recon-exception-resolved')
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: say(reconciliation, 'exceptions'), exact: true }).scrollIntoViewIfNeeded()
  await bank.inspect('recon-exceptions-resolved')
})

test('an auditor reads an exception and sees who resolves it', async ({ page, bank }) => {
  await openAfter(bank, 'AUDITOR01', '/reconciliation?exception=EX1', async ({ client }) => {
    await client.command('EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '7700888', beneficiaryName: 'Sari Dewi', amount: '100000.00' }, { requestKey: 'order-without-answer', channel: 'TELLER' })
  })
  await expect(page.getByRole('dialog').getByRole('button', { name: /Fajar Nugroho/ })).toBeVisible()
  await bank.inspect('recon-exception-read')
})
