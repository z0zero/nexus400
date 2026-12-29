import branchFile from '@contracts/catalog/branches.json'
import currencyFile from '@contracts/catalog/currencies.json'
import productFile from '@contracts/catalog/products.json'
import * as queries from '@/engine/queries'
import type { EngineState } from '@/engine/types'
import { add } from '@/lib/money'
import { MAX_STATEMENT_DAYS } from '../books'
import type { Account, AccountDetail, Customer, CustomerDetail, DataOf, Schemas } from '../contract'
import { needs, type SimReads } from './reads'
import { found, inRange, pageOfRecords, shapeOf, toRecord } from './shape'

const customerShape = shapeOf<Customer>({ cifNo: 'cif_no', branch: 'branch_code', name: 'customer_name', type: 'customer_type', riskRating: 'risk_rating', status: 'customer_status', openedOn: 'opened_on', accountCount: 'account_count' })

const accountShape = shapeOf<Account>({
  accountNo: 'account_no',
  cifNo: 'cif_no',
  customerName: 'customer_name',
  branch: 'branch_code',
  productCode: 'product_code',
  kind: 'product_kind',
  controlGl: 'control_gl',
  currency: 'currency',
  status: 'account_status',
  restriction: 'restriction',
  ledgerBalance: 'ledger_balance',
  holdBalance: 'hold_balance',
  availableBalance: 'available_balance',
  accruedInterest: 'accrued_interest',
  accruedPosted: 'accrued_posted',
  openedOn: 'opened_on',
  closedOn: 'closed_on',
  lastCustomerTxnOn: 'last_customer_txn_on',
  reactivatedOn: 'reactivated_on',
})

const holdShape = shapeOf<Schemas['Hold']>({ holdId: 'hold_id', accountNo: 'account_no', amount: 'amount', reason: 'reason', status: 'hold_status', placedBy: 'placed_by', placedAt: 'placed_at', releasedBy: 'released_by', releasedAt: 'released_at' })

const statementLineShape = shapeOf<Schemas['StatementLine']>({
  reference: 'reference',
  lineNo: 'line_no',
  txnCode: 'txn_code',
  businessDate: 'business_date',
  postedAt: 'posted_at',
  channel: 'channel',
  narrative: 'narrative',
  drCr: 'dr_cr',
  amount: 'amount',
  balanceAfter: 'balance_after',
})

function customerDetail(state: EngineState, cifNo: string): CustomerDetail {
  const row = found(queries.customer(state, cifNo), 'CUSTOMER_NOT_FOUND')
  const accounts = queries.accounts(state, { cifNo })
  const deposits = accounts.filter(({ product_kind, account_status }) => product_kind !== 'LOAN' && account_status !== 'CLOSED')
  const loans = accounts.filter(({ product_kind }) => product_kind === 'LOAN')
  return {
    ...toRecord(customerShape, row),
    email: row.email,
    phone: row.phone,
    deposits: currencyFile.currencies.flatMap(({ code }) => {
      const own = deposits.filter(({ currency }) => currency === code)
      return own.length ? [{ currency: code, amount: add(...own.map(({ ledger_balance }) => ledger_balance)) }] : []
    }),
    loansOutstandingIdr: add('0.00', ...loans.map(({ ledger_balance }) => ledger_balance)),
  } as CustomerDetail
}

function accountDetail(state: EngineState, accountNo: string): AccountDetail {
  const account = toRecord(accountShape, found(queries.account(state, accountNo), 'ACCOUNT_NOT_FOUND'))
  const product = productFile.products.find(({ code }) => code === account.productCode)
  return {
    ...account,
    productName: product?.name ?? account.productCode,
    branchName: branchFile.branches.find(({ code }) => code === account.branch)?.name ?? account.branch,
    minBalance: product?.minBalance ?? '0.00',
  }
}

export const customerReads: SimReads<'customers' | 'customers/{cifNo}' | 'customers/{cifNo}/accounts' | 'accounts' | 'accounts/{accountNo}' | 'accounts/{accountNo}/statement' | 'accounts/{accountNo}/holds'> = {
  customers: { access: needs('cif:read'), run: ({ state }, { page, size, ...filter }) => pageOfRecords(customerShape, queries.customers(state, filter), { page, size }) },
  'customers/{cifNo}': { access: needs('cif:read'), run: ({ state }, { cifNo }) => customerDetail(state, cifNo) },
  'customers/{cifNo}/accounts': {
    access: needs('account:read'),
    run: ({ state }, { cifNo, ...paging }) => {
      found(queries.customer(state, cifNo), 'CUSTOMER_NOT_FOUND')
      return pageOfRecords(accountShape, queries.accounts(state, { cifNo }), paging)
    },
  },
  accounts: { access: needs('account:read'), run: ({ state }, { page, size, ...filter }) => pageOfRecords(accountShape, queries.accounts(state, filter), { page, size }) },
  'accounts/{accountNo}': { access: needs('account:read'), run: ({ state }, { accountNo }) => accountDetail(state, accountNo) },
  'accounts/{accountNo}/statement': {
    access: needs('account:read'),
    run: ({ state }, { accountNo, ...range }) => {
      const { customerName, branch, productCode, currency } = accountDetail(state, accountNo)
      const { lines, ...statement } = inRange(found(queries.statement(state, accountNo, range), 'ACCOUNT_NOT_FOUND'), MAX_STATEMENT_DAYS)
      return { ...statement, customerName, branch, productCode, currency, lines: lines.map((line) => toRecord(statementLineShape, line)) } as DataOf<'accounts/{accountNo}/statement'>
    },
  },
  'accounts/{accountNo}/holds': {
    access: needs('account:read'),
    run: ({ state }, { accountNo, ...paging }) => {
      found(queries.account(state, accountNo), 'ACCOUNT_NOT_FOUND')
      return pageOfRecords(holdShape, queries.holds(state, { accountNo }), paging)
    },
  },
}
