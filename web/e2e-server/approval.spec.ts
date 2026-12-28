import { approvals } from '../src/i18n/approvals.id'
import { posting } from '../src/i18n/posting.id'
import { must, send } from './bank'
import { sql } from './stack'
import { beforeRoles } from '../e2e/support'
import { expect, test } from './support'

const DINA = '001400000001'
const BAHARI = '003410000001'

test('nobody approves a request of their own, not even past the pages', async ({ page, bank, say, another }) => {
  await must('HEADTLR01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '001400000002', amount: '500000.00' })
  await must('HEADTLR01', 'REVERSAL', { reference: 'NX40019', reason: 'Wrong beneficiary' })

  await bank.signIn('HEADTLR01', '/approvals/AP1')
  await expect(page.getByText(say(approvals, 'self'))).toBeVisible()
  await expect(page.getByRole('button', { name: say(approvals, 'approve') })).toHaveCount(0)
  await bank.inspect('self-approval')

  const refused = await send('HEADTLR01', 'APPROVE', { approvalId: 'AP1' })
  expect(refused.error?.symbol).toBe('SELF_APPROVAL_FORBIDDEN')
  expect(sql("select status from approval where approval_id = 'AP1'")).toBe('PENDING')

  const other = await another()
  await other.signIn('HEADTLR02', '/approvals/AP1')
  await other.page.getByRole('button', { name: say(approvals, 'approve') }).click()
  await expect(other.message()).toHaveText(say(approvals, 'message.approved', { reference: 'NX40020' }))

  // The first browser learns it with the next reading.
  await bank.functionKey('F5')
  await expect(bank.message()).toHaveText(say(approvals, 'message.approved.by', { name: 'Rini Astuti', reference: 'NX40020' }))
})

test('an amount above the authority goes to somebody whose authority covers it', async ({ page, bank, say }) => {
  await must('TELLER31', 'TRANSFER_INTERNAL', { fromAccountNo: BAHARI, toAccountNo: DINA, amount: '600000000.00' })
  expect(sql("select status from approval where approval_id = 'AP1'")).toBe('PENDING')
  await bank.signIn('HEADTLR31', '/approvals')
  await bank.inspect('approvals')
  await bank.open('/approvals/AP1')
  await expect(page.getByText(beforeRoles(say(approvals, 'authority', { limit: '{roles}' })))).toBeVisible()
  await bank.inspect('above-authority')
  await bank.actAs('BRMGR31')
  await page.getByRole('button', { name: say(approvals, 'reject'), exact: true }).click()
  await page.getByRole('textbox').fill('Papers are missing')
  await bank.inspect('reject')
  await page.getByRole('button', { name: say(approvals, 'reject.send') }).click()
  await expect(bank.message()).toHaveText(say(approvals, 'message.rejected'))
  await bank.actAs('TELLER31')
  await expect(bank.message()).toHaveText(say(approvals, 'message.rejected.by', { name: 'Siti Rahmah' }))
  await expect(page.getByText('Papers are missing')).toBeVisible()
  await expect(page.getByText(say(posting, 'submit'))).toHaveCount(0)
  await bank.inspect('rejected')
})
