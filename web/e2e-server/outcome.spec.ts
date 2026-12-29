import { approvals } from '../src/i18n/approvals.id'
import { common } from '../src/i18n/common.id'
import { posting } from '../src/i18n/posting.id'
import { must } from './bank'
import { holdLock, sql, sqlUntil } from './stack'
import type { Say } from '../e2e/support'
import { expect, test, type ServerBank } from './support'

const DINA = '001400000001'
const RAKA = '001400000002'
const COMMAND = '**/api/v1/commands/**'

const balance = () => sql(`select ledger_balance from account where account_no = '${DINA}'`)
const journals = () => sql('select count(*) from journal where journal_no >= 40019')

/** Waits for the open outcome. Nothing but the check may be offered before the bank was asked. */
async function expectUnknown(bank: ServerBank, say: Say, name?: string) {
  const { page } = bank
  await expect(page.getByRole('group', { name: say(common, 'unknown.title') })).toBeFocused({ timeout: 30_000 })
  const retry = page.getByRole('button', { name: say(common, 'unknown.retry') })
  await expect(retry).toHaveCount(0)
  if (name) await bank.inspect(name)
  return { check: () => page.getByRole('button', { name: say(common, 'unknown.check') }).click(), retry }
}

/** Kills the database session of a command after its commit was written and before the server heard of it. */
async function killWhileCommitting(command: () => Promise<void>): Promise<void> {
  try {
    // The commit now waits for a standby that does not exist.
    sql("alter system set synchronous_standby_names = 'missing'")
    sql('select pg_reload_conf()')
    await command()
    const session = await sqlUntil("select pid from pg_stat_activity where usename = 'nexus400_server' and wait_event = 'SyncRep' limit 1")
    expect(sql(`select pg_terminate_backend(${session})`)).toBe('t')
  } finally {
    sql('alter system reset synchronous_standby_names')
    sql('select pg_reload_conf()')
  }
}

test('a database session that is killed while it commits leaves a transfer that is found and never sent twice', async ({ page, bank, say }) => {
  await bank.signIn('TELLER01')
  await bank.reviewTransfer(DINA, RAKA, '500000')
  await killWhileCommitting(() => bank.post.click())
  const { check } = await expectUnknown(bank, say, 'killed-while-committing')
  // The money has moved, although the server could not say so.
  expect([balance(), journals()]).toEqual(['12000000.00', '1'])
  await check()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
  await expect(bank.message()).toContainText('NX40019')
  await bank.inspect('found-again')
  expect([balance(), journals()]).toEqual(['12000000.00', '1'])
})

test('a database session that is killed before it commits leaves nothing, and the same key posts once', async ({ page, bank, say }) => {
  await bank.signIn('TELLER01')
  await bank.reviewTransfer(DINA, RAKA, '500000')
  // A lock on the account holds the transfer in the middle of its transaction. The lock ends with the session that is killed next.
  const holder = holdLock(`select 1 from account where account_no = '${DINA}' for update`)
  try {
    await holder.held
    await bank.post.click()
    const session = await sqlUntil("select pid from pg_stat_activity where usename = 'nexus400_server' and wait_event_type = 'Lock' limit 1")
    expect(sql(`select pg_terminate_backend(${session})`)).toBe('t')
  } finally {
    await holder.release()
  }
  const { check, retry } = await expectUnknown(bank, say, 'killed-before-commit')
  expect([balance(), journals()]).toEqual(['12500000.00', '0'])
  await check()
  await expect(page.getByText(say(common, 'unknown.notFound'))).toBeVisible()
  await bank.inspect('nothing-found')
  await retry.click()
  await expect(page).toHaveURL(/#\/receipt\/NX4\d+$/)
  expect([balance(), journals()]).toEqual(['12000000.00', '1'])
})

test('a reply that is lost on the way leads to the posting, also after a reload', async ({ page, bank, say }) => {
  await bank.signIn('TELLER01')
  await bank.reviewTransfer(DINA, RAKA, '500000')
  let answered = false
  // The bank receives and posts the request. The connection of the browser breaks before the answer.
  await page.route(COMMAND, async (route) => {
    answered = (await route.fetch()).ok()
    await route.abort('connectionreset')
  })
  await bank.post.click()
  await expectUnknown(bank, say, 'reply-lost')
  expect([answered, balance()]).toEqual([true, '12000000.00'])
  await page.reload()
  const { check } = await expectUnknown(bank, say)
  await page.unroute(COMMAND)
  await check()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
  expect(journals()).toBe('1')
})

test('a request that never arrives is sent again only after the bank was asked', async ({ page, bank, say }) => {
  await bank.signIn('TELLER01')
  await bank.reviewTransfer(DINA, RAKA, '500000')
  await page.route('**/api/v1/**', (route) => route.abort('connectionreset'))
  await bank.post.click()
  const { check, retry } = await expectUnknown(bank, say, 'never-arrived')
  await check()
  await expect(page.getByText(say(common, 'unknown.unreachable'))).toBeVisible()
  await expect(retry).toHaveCount(0)
  await page.unroute('**/api/v1/**')
  await check()
  await expect(page.getByText(say(common, 'unknown.notFound'))).toBeVisible()
  expect(journals()).toBe('0')
  await retry.click()
  await expect(page).toHaveURL(/#\/receipt\/NX40019$/)
  expect([balance(), journals()]).toEqual(['12000000.00', '1'])
})

test('an approval without an answer is decided once', async ({ page, bank, say }) => {
  await must('TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '500000.00' })
  await must('TELLER01', 'REVERSAL', { reference: 'NX40019', reason: 'Wrong beneficiary' })
  await bank.signIn('HEADTLR01', '/approvals/AP1')
  await killWhileCommitting(() => page.getByRole('button', { name: say(approvals, 'approve') }).click())
  const { check } = await expectUnknown(bank, say, 'approval-unknown')
  await expect(bank.message()).toHaveText(say(posting, 'message.unknown'))
  await check()
  await expect(bank.message()).toHaveText(say(approvals, 'message.approved', { reference: 'NX40020' }))
  expect([balance(), journals()]).toEqual(['12500000.00', '2'])
})
