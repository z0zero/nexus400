import { approvals } from '../src/i18n/approvals.id'
import { nav } from '../src/i18n/nav.id'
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
  expect(sql(`select count(*) from journal_line where account_no = '${DINA}' and journal_no >= 40019`)).toBe('1')
  await winner.inspect('posted')
  // The refused browser shows the balance the other one left behind, or its refusal would contradict the page.
  await expect(loser.page.getByText(left === '4500000.00' ? 'Rp4.500.000' : 'Rp3.500.000').first()).toBeVisible()
  await loser.inspect('refused')
})

test('two people decide the same request, and the second one learns who was faster', async ({ bank, another, say }) => {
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
  await expect(other.message()).toHaveText(say(approvals, 'message.approved.by', { name: 'Yusuf Hamdani', reference: 'NX40020' }))
  await expect(other.page.getByRole('heading', { level: 1 })).toBeFocused()
  await other.inspect('decided-by-somebody-else')
  expect(sql(`select ledger_balance from account where account_no = '${DINA}'`)).toBe('12500000.00')
})

test('a request that arrives while the approver is on another page waits there on the way back', async ({ page, bank, another, say }) => {
  await bank.signIn('HEADTLR01')
  await bank.choose(say(nav, 'approvals'))
  await expect(page.getByText(say(approvals, 'empty.title'))).toBeVisible()
  await bank.choose(say(nav, 'daySheet'))

  const other = await another()
  await other.signIn('TELLER01')
  await other.reviewTransfer(DINA, RAKA, '500000')
  await other.post.click()
  await expect(other.page).toHaveURL(/#\/receipt\/NX40019$/)
  await must('TELLER01', 'REVERSAL', { reference: 'NX40019', reason: 'Wrong beneficiary' })

  await bank.choose(say(nav, 'approvals'))
  await expect(page.getByRole('main').getByText('AP1').first()).toBeVisible()
  await expect(page.getByText(say(approvals, 'empty.title'))).toHaveCount(0)
  // The balance that a colleague changed is as fresh as the request.
  await bank.open(`/accounts/${DINA}`)
  await expect(page.getByRole('main').getByText('12.000.000').first()).toBeVisible()
  expect(sql(`select ledger_balance from account where account_no = '${DINA}'`)).toBe('12000000.00')
})
