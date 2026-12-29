import { daysBetween } from '@/engine/calendar'
import * as queries from '@/engine/queries'
import type { Schemas } from '../contract'
import { needs, type SimReads } from './reads'
import { found, inRange, pageOf, pageOfRecords, shapeOf, toRecord } from './shape'

const tillShape = shapeOf<Omit<Schemas['Till'], 'userName'>>({
  tillId: 'till_id',
  userId: 'user_id',
  branch: 'branch_code',
  businessDate: 'business_date',
  currency: 'currency',
  openingAmount: 'opening_amount',
  cashIn: 'cash_in',
  cashOut: 'cash_out',
  expectedAmount: 'expected_amount',
  countedAmount: 'counted_amount',
  differenceAmount: 'difference_amount',
  status: 'till_status',
  openedAt: 'opened_at',
  closedAt: 'closed_at',
  closedBy: 'closed_by',
})

const depositShape = shapeOf<Schemas['TermDeposit']>({
  accountNo: 'account_no',
  cifNo: 'cif_no',
  customerName: 'customer_name',
  branch: 'branch_code',
  productCode: 'product_code',
  linkedAccountNo: 'linked_account_no',
  principal: 'principal',
  rate: 'rate',
  termMonths: 'term_months',
  startDate: 'start_date',
  maturityDate: 'maturity_date',
  instruction: 'instruction',
  status: 'td_status',
  accruedPosted: 'accrued_posted',
  rolloverCount: 'rollover_count',
})

const loanShape = shapeOf<Schemas['Loan']>({
  accountNo: 'account_no',
  cifNo: 'cif_no',
  customerName: 'customer_name',
  branch: 'branch_code',
  productCode: 'product_code',
  settlementAccountNo: 'settlement_account_no',
  principal: 'principal',
  outstanding: 'outstanding',
  rate: 'rate',
  penaltyRate: 'penalty_rate',
  termMonths: 'term_months',
  startDate: 'start_date',
  payment: 'payment',
  status: 'loan_status',
  dueCount: 'due_count',
  oldestDueDate: 'oldest_due_date',
})

const instalmentShape = shapeOf<Schemas['LoanInstalment']>({
  number: 'instalment_no',
  dueDate: 'due_date',
  principal: 'principal',
  interest: 'interest',
  penalty: 'penalty',
  status: 'instalment_status',
  recognisedOn: 'recognised_on',
  paidOn: 'paid_on',
  paidReference: 'paid_reference',
})

const orderShape = shapeOf<Schemas['PaymentOrder']>({
  orderId: 'order_id',
  rail: 'rail',
  fromAccountNo: 'account_no',
  toBank: 'to_bank',
  toAccountNo: 'to_account_no',
  beneficiaryName: 'beneficiary_name',
  amount: 'amount',
  fee: 'fee',
  status: 'order_status',
  reference: 'reference',
  settlementReference: 'settlement_reference',
  businessDate: 'business_date',
  maker: 'maker',
  createdAt: 'created_at',
  resolvedAt: 'resolved_at',
  adapterMessage: 'adapter_message',
})

const suspenseShape = shapeOf<Schemas['SuspenseItem']>({
  suspenseId: 'suspense_id',
  rail: 'rail',
  toAccountNo: 'to_account_no',
  amount: 'amount',
  currency: 'currency',
  reason: 'reason',
  senderBank: 'sender_bank',
  senderName: 'sender_name',
  status: 'suspense_status',
  reference: 'reference',
  resolutionReference: 'resolution_reference',
  businessDate: 'business_date',
  createdAt: 'created_at',
  resolvedAt: 'resolved_at',
})

const virtualAccountShape = shapeOf<Schemas['VirtualAccount']>({ vaNo: 'va_no', name: 'va_name', accountNo: 'account_no', customerName: 'customer_name', status: 'va_status' })
const billerShape = shapeOf<Schemas['Biller']>({ billerCode: 'biller_code', name: 'biller_name' })
const merchantShape = shapeOf<Schemas['Merchant']>({ merchantId: 'merchant_id', name: 'merchant_name', city: 'city' })
const rateShape = shapeOf<Schemas['FxRateRecord']>({ currency: 'currency', rateDate: 'rate_date', buy: 'buy_rate', mid: 'mid_rate', sell: 'sell_rate' })

export const productReads: SimReads<
  'tills' | 'term-deposits' | 'term-deposits/{accountNo}' | 'loans' | 'loans/{accountNo}' | 'payments/orders' | 'payments/virtual-accounts' | 'payments/billers' | 'payments/merchants' | 'suspense' | 'fx/rates' | 'fx/rates/history'
> = {
  tills: {
    access: { any: ['till:read'], own: 'till:operate' },
    run: ({ state, user, seesAll }, { businessDate = state.day.businessDate, user: owner, ...paging }) => {
      const { items, ...rest } = pageOf(queries.tills(state, { businessDate, userId: seesAll ? owner : user.userId }), paging)
      return { ...rest, items: items.map((row) => ({ ...toRecord(tillShape, row), userName: state.users[row.user_id]?.name ?? row.user_id })) }
    },
  },
  'term-deposits': { access: needs('account:read'), run: ({ state }, paging) => pageOfRecords(depositShape, queries.termDeposits(state), paging) },
  'term-deposits/{accountNo}': {
    access: needs('account:read'),
    run: ({ state }, { accountNo }) => {
      const { deposit, accruedInterest, projection } = found(queries.termDeposit(state, accountNo), 'ACCOUNT_NOT_FOUND')
      return { ...toRecord(depositShape, deposit), accruedInterest, projection }
    },
  },
  loans: { access: needs('loan:read', 'loan:repay'), run: ({ state }, paging) => pageOfRecords(loanShape, queries.loans(state), paging) },
  'loans/{accountNo}': {
    access: needs('loan:read', 'loan:repay'),
    run: ({ state }, { accountNo }) => {
      const { loan, instalments, payoffQuote } = found(queries.loan(state, accountNo), 'ACCOUNT_NOT_FOUND')
      return { ...toRecord(loanShape, loan), instalments: instalments.map((row) => toRecord(instalmentShape, row)), payoffQuote }
    },
  },
  'payments/orders': { access: needs('journal:read'), run: ({ state }, { status, ...paging }) => pageOfRecords(orderShape, queries.paymentOrders(state, { status }), paging) },
  'payments/virtual-accounts': { access: needs('account:read'), run: ({ state }, { status, ...paging }) => pageOfRecords(virtualAccountShape, queries.virtualAccounts(state, { status }), paging) },
  'payments/billers': { access: needs('params:read'), run: ({ state }, paging) => pageOfRecords(billerShape, queries.billers(state), paging) },
  'payments/merchants': { access: needs('params:read'), run: ({ state }, paging) => pageOfRecords(merchantShape, queries.merchants(state), paging) },
  suspense: { access: needs('recon:read'), run: ({ state }, { status, ...paging }) => pageOfRecords(suspenseShape, queries.suspenseItems(state, { status }), paging) },
  'fx/rates/history': { access: needs('params:read'), run: ({ state }, { currency, from, to, ...paging }) => pageOfRecords(rateShape, queries.fxRateHistory(state, { currency, ...inRange({ from, to }) }), paging) },
  'fx/rates': {
    access: needs('params:read'),
    run: ({ state }, { date = state.day.businessDate, ...paging }) => {
      const maxAge = Number(state.parameters['fx.rate.maxAgeDays']?.value ?? 0)
      const { items, ...rest } = pageOf(queries.fxRates(state, date), paging)
      return { ...rest, items: items.map((row) => ({ ...toRecord(rateShape, row), usable: daysBetween(row.rate_date, date) <= maxAge })) }
    },
  },
}
