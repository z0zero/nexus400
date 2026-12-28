import { approvals } from '../src/i18n/approvals.id'
import { must } from './bank'
import { sql } from './stack'
import { expect, test } from './support'

const DINA = '001400000001'
const RAKA = '001400000002'

test('two browsers spend the same balance, and the bank posts only one of them', async ({ page, bank, another, refusal }) => {
  const other = await another()
  await bank.signIn('TELLER01')
  await other.signIn('TELLER02')
  // Each amount is covered on its own. Together they are more than the 12.500.000 of the account.
  await bank.reviewTransfer(DINA, RAKA, '8000000')
  await other.reviewTransfer(DINA, '001400000003', '9000000')
  await Promise.all([bank.post.click(), other.post.click()])

  const refused = (browser: typeof bank) => browser.page.getByRole('group', { name: refusal('INSUFFICIENT_FUNDS') })
  await expect(async () => {
    const receipts = [page, other.page].filter((each) => /#\/receipt\//.test(each.url())).length
    expect([receipts, (await refused(bank).count()) + (await refused(other).count())]).toEqual([1, 1])
  }).toPass()
  const [winner, loser, left] = /#\/receipt\//.test(page.url()) ? [bank, other, '4500000.00'] : [other, bank, '3500000.00']
  expect(sql(`select ledger_balance from account where account_no = '${DINA}'`)).toBe(left)
  expect(sql(`select count(distinct j.reference) from journal j join journal_line l on l.reference = j.reference where l.account_no = '${DINA}' and j.business_date = (select business_date from business_day) and j.reference >= 'NX40019'`)).toBe('1')
  await winner.inspect('posted')
  await loser.inspect('refused')

  // The refused browser reads the balance the other one left behind.
  await loser.page.keyboard.press('Escape')
  await loser.open('/customers/0010000001')
  await expect(loser.page.locator(`[data-available="${DINA}"]:visible`)).toHaveText(left === '4500000.00' ? '4.500.000' : '3.500.000')
})

test('two people decide the same request, and the second one learns that it is decided', async ({ page, bank, another, say, refusal }) => {
  await must('TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '500000.00' })
  await must('TELLER01', 'REVERSAL', { reference: 'NX40019', reason: 'Wrong beneficiary' })
  const other = await another()
  await bank.signIn('HEADTLR01', '/approvals/AP1')
  await other.signIn('HEADTLR02', '/approvals/AP1')
  const approve = (browser: typeof bank) => browser.page.getByRole('button', { name: say(approvals, 'approve') })
  await expect(approve(bank)).toBeVisible()
  await expect(approve(other)).toBeVisible()
  await approve(bank).click()
  await expect(bank.message()).toHaveText(say(approvals, 'message.approved', { reference: 'NX40020' }))
  await approve(other).click()
  await expect(other.page.getByText(refusal('APPROVAL_NOT_PENDING')).first()).toBeVisible()
  await other.inspect('decided-by-somebody-else')
  expect(sql(`select ledger_balance from account where account_no = '${DINA}'`)).toBe('12500000.00')
  await other.functionKey('F5')
  await expect(other.message()).toHaveText(say(approvals, 'message.approved', { reference: 'NX40020' }))
  expect(page.url()).toContain('/approvals/AP1')
})
