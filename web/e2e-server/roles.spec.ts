import { readFileSync } from 'node:fs'
import { common } from '../src/i18n/common.id'
import { nav } from '../src/i18n/nav.id'
import { load, must } from './bank'
import { expect, test } from './support'

const { roles } = JSON.parse(readFileSync(new URL('../../contracts/catalog/roles.json', import.meta.url), 'utf8')) as { roles: { code: string; permissions: string[] }[] }
const STAFF = { CUSTOMER_SERVICE: 'CSR01', TELLER: 'TELLER01', HEAD_TELLER: 'HEADTLR01', BRANCH_MANAGER: 'BRMGR01', LOAN_OFFICER: 'LOANOFC01', BACK_OFFICE: 'BACKOFC01', FINANCE: 'FINANCE01', AUDITOR: 'AUDITOR01', OPERATOR: 'OPER01', ADMIN: 'ADMIN01' } as const

const DINA = '001400000001'
const RAKA = '001400000002'
/** A record behind every address with a number. The work below creates the ones that the seed does not hold. */
const RECORDS: Readonly<Record<string, string>> = {
  ':cifNo': '0010000001', ':gl': '2010', ':reference': 'NX40014', ':approvalId': 'AP1', ':orderId': 'PO1', ':suspenseId': 'SU1', ':runId': 'BR1', ':flagId': 'RF1', ':experiment': 'lost-reply', ':tellerId': 'TELLER01',
}
const ACCOUNTS: Readonly<Record<string, string>> = { '/accounts': DINA, '/deposits': '001500000001', '/loans': '001700000001' }

async function aNightAndSomeWork(): Promise<void> {
  await must('TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' })
  for (const [kind, businessDate] of [['EOD', '2026-01-30'], ['EOM', '2026-01-30'], ['SOD', '2026-02-02']]) await must('OPER01', 'BATCH_RUN', { kind, businessDate })
  const { reference } = await must('TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: RAKA, amount: '500000.00' })
  await must('TELLER01', 'REVERSAL', { reference: reference!, reason: 'Wrong beneficiary' })
  await must('TELLER01', 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'BANK-B', toAccountNo: '1234567890', beneficiaryName: 'Synthetic Receiver', amount: '250000.00' })
  await must('SVCCHNL', 'INCOMING_CREDIT', { rail: 'RTGS', toAccountNo: '999999999999', amount: '1250000.00', senderBank: 'BANK-C', senderName: 'Synthetic Sender' }, { channel: 'RAIL' })
  await must('SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, { channel: 'MOBILE' })
}

test('every role reaches the pages of its rights and is told why the others stay closed', async ({ page, bank, say }, { project }) => {
  test.skip(project.name !== 'server-desktop', 'The rights do not depend on the width.')
  test.setTimeout(900_000)
  await aNightAndSomeWork()
  const { AREAS, MENU } = await load<typeof import('../src/app/routes')>('./src/app/routes.ts')
  const pages = AREAS.filter(({ ready }) => ready).flatMap(({ routes }) => routes)
  const denied = say(common, 'denied.title')
  const problems: string[] = []
  let place = ''
  /** Who cannot read every request is told that this one does not exist. */
  let ownOnly = false
  page.on('response', (response) => {
    // Before the sign-in the page asks who it is.
    if (response.status() >= 400 && !response.url().endsWith('/auth/me') && !(ownOnly && response.status() === 404 && response.url().endsWith('/approvals/AP1'))) problems.push(`${place}: ${response.status()} ${new URL(response.url()).pathname}`)
  })

  for (const [role, userId] of Object.entries(STAFF)) {
    const rights = roles.find(({ code }) => code === role)!.permissions
    const allowed = ({ permissions }: { permissions: readonly string[] }) => permissions.length === 0 || permissions.some((permission) => rights.includes(permission))
    ownOnly = !rights.includes('approval:read')
    await bank.signIn(userId)
    const offered = await page.getByRole('navigation', { name: say(nav, 'menu') }).getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
    expect(offered, role).toEqual(expect.arrayContaining(MENU.filter(({ route }) => allowed(route)).map(({ route }) => `#${route.path}`)))
    expect(offered.length, role).toBe(MENU.filter(({ route }) => allowed(route)).length)
    for (const route of pages) {
      const path = route.path.replace(/:\w+/g, (part) => (part === ':accountNo' ? ACCOUNTS[`/${route.path.split('/')[1]}`]! : RECORDS[part]!))
      place = `${role} ${path}`
      await bank.open(path).catch(() => problems.push(`${place}: never ready`))
      const isDenied = (await page.getByRole('heading', { name: denied, exact: true }).count()) > 0
      if (isDenied === allowed(route)) problems.push(`${place}: ${isDenied ? 'closed' : 'open'}`)
      for (const text of [say(common, 'failed.title'), say(nav, 'missing.title')]) if (await page.getByText(text, { exact: true }).count()) problems.push(`${place}: ${text}`)
    }
    await bank.signOut()
  }
  expect(problems).toEqual([])
})
