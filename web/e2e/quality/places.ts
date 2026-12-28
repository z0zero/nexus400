import { runnerImport } from 'vite'
import type { PageRoute } from '../../src/app/area'
import { closeDays, must } from '../../test/support/history'
import { resolve, type History } from '../history'

const DINA = '001400000001'
const RAKA = '001400000002'

/**
 * A bank that has something on every page: one closed day behind it, then a day with postings, requests that wait, an order in
 * doubt, money without an owner, a risk flag, a failed control total and a till with counted cash.
 */
export async function busyDay({ client, run }: History): Promise<void> {
  const demo = client.demo!
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: DINA, toAccountNo: '002400000001', amount: '500000.00' })
  await closeDays(client, 1)
  await must(client, 'TILL_OPEN', { amount: '20000000.00' })
  run('TELLER01', 'CASH_DEPOSIT', { accountNo: DINA, amount: '2500000.00' })
  run('TELLER01', 'BILL_PAYMENT', { fromAccountNo: DINA, billerCode: 'PWR01', billReference: 'SYN-2026-01', amount: '350000.00' })
  for (const [to, amount] of [['1234567890', '1000000.00'], ['1234567999', '750000.00'], ['1234567888', '1250000.00']] as const)
    run('TELLER01', 'EXTERNAL_TRANSFER', { rail: 'BIFAST', fromAccountNo: DINA, toBank: 'Synthetic Bank', toAccountNo: to, beneficiaryName: 'Synthetic Beneficiary', amount })
  run('SVCCHNL', 'INCOMING_CREDIT', { rail: 'BIFAST', senderBank: 'Synthetic Bank', senderName: 'Synthetic Sender', toAccountNo: '009400000001', amount: '1500000.00' }, 'RAIL')
  run('SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '100000000.00' }, 'MOBILE')
  run('TELLER01', 'CASH_WITHDRAWAL', { accountNo: '001400000005', amount: '2000000.00' })
  run('TELLER01', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: DINA, amount: '60000000.00' })
  run('CSR01', 'HOLD_PLACE', { accountNo: RAKA, amount: '500000.00', reason: 'Guarantee 88' })
  run('ADMIN01', 'PARAMETER_UPDATE', { key: 'risk.largeCash.idr', value: '400000000.00', reason: 'Threshold of the new cash policy' })
  run('BACKOFC01', 'RECONCILE', {})
  demo.actAs('TELLER01')
}

/** An address for every page that needs one. A new page with a parameter has to be added here. */
const ADDRESSES: Readonly<Record<string, string>> = {
  '/accounts/:accountNo': `/accounts/${DINA}`,
  '/accounts/:accountNo/statement': `/accounts/${DINA}/statement`,
  '/approvals/:approvalId': '/approvals/AP1',
  '/architecture/decisions/:number': '/architecture/decisions/0007',
  '/batch/:runId': '/batch/BR1',
  '/customers/:cifNo': '/customers/0010000001',
  '/deposits/:accountNo': '/deposits/001500000001',
  '/journal/:reference': '/journal/NX40018',
  '/lab/:experiment': '/lab/interruption',
  '/ledger/:gl': '/ledger/2010',
  '/loans/:accountNo': '/loans/001700000001',
  '/parity/:scenario': '/parity/SC-012-month-end',
  '/payments/orders/:orderId': '/payments/orders/PO3',
  '/payments/incoming/:suspenseId': '/payments/incoming/SU1',
  '/payments/receipt/:reference': '/payments/receipt/NX40057',
  '/receipt/:reference': '/receipt/NX40019',
  '/risk/:flagId': '/risk/RF1',
  '/rules/:rule': '/rules/POST-FXD',
  '/till/receipt/:reference': '/till/receipt/NX40056',
  '/till/close/:tellerId': '/till/close/TELLER01',
  '/tours/:tour': '/tours/banking',
  '/tours/source/:source': '/tours/source/gate',
}

/** The person whose work the page is, before the ones who may only read it. */
const PEOPLE = ['TELLER01', 'CSR01', 'LOANOFC01', 'BACKOFC01', 'FINANCE01', 'OPER01', 'AUDITOR01', 'ADMIN01', 'HEADTLR01', 'BRMGR01'] as const
const ROLES: Readonly<Record<(typeof PEOPLE)[number], string>> = { TELLER01: 'TELLER', CSR01: 'CUSTOMER_SERVICE', LOANOFC01: 'LOAN_OFFICER', BACKOFC01: 'BACK_OFFICE', FINANCE01: 'FINANCE', OPER01: 'OPERATOR', AUDITOR01: 'AUDITOR', ADMIN01: 'ADMIN', HEADTLR01: 'HEAD_TELLER', BRMGR01: 'BRANCH_MANAGER' }

export interface Place {
  code: string
  path: string
  user: string
}

export interface Places {
  places: readonly Place[]
  /** Pages without an address in this file. */
  unknown: readonly string[]
}

/** Every route of the product, read from its own list, with a person who may open it. The first page differs for each role. */
export async function placesOf(): Promise<Places> {
  const { module: app } = await runnerImport<typeof import('../../src/app/routes')>('./src/app/routes.ts', { resolve })
  const { module: catalog } = await runnerImport<typeof import('../../src/data/catalog')>('./src/data/catalog.ts', { resolve })
  const mayOpen = ({ permissions }: PageRoute, user: (typeof PEOPLE)[number]) => permissions.length === 0 || permissions.some((permission) => catalog.permissionsOf(ROLES[user]).includes(permission))
  const places: Place[] = []
  const unknown: string[] = []
  for (const area of app.AREAS)
    for (const route of area.routes) {
      const path = route.path.includes(':') ? ADDRESSES[route.path] : route.path
      const people = PEOPLE.filter((user) => mayOpen(route, user))
      if (!path || !people.length) unknown.push(route.path)
      else for (const user of path === '/' ? people : people.slice(0, 1)) places.push({ code: route.code, path, user })
    }
  return { places, unknown }
}
