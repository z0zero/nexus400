/**
 * Rows of the read views in contracts/read-views.json: same column names, money as decimal text.
 * The simulation has no database, so these functions are its views.
 */
import { availableBalance, controlGl, holdBalance, isTransactional, productOf } from '../accounts'
import { journalAmount } from '../journal'
import { type Minor, formatMoney } from '../money'
import { expectedCash } from '../tills'
import type {
  Account, Approval, AuditRecord, AuditSeal, BatchRun, BatchStep, Customer, EngineState, FxRate, Hold, Instalment, Journal, JournalLine,
  Loan, OperationalException, Parameter, PaymentOrder, ReconCheck, ReconRun, RiskFlag, StoredResult, SuspenseItem, TermDeposit, Till, User, VirtualAccount,
} from '../types'

export const userRow = (user: User) => ({
  user_id: user.userId, user_name: user.name, role_code: user.role, branch_code: user.branch, user_status: user.status,
})

export const businessDayRow = ({ day }: EngineState) => ({ business_date: day.businessDate, day_state: day.state, previous_date: day.previousDate })

export const customerRow = (customer: Customer, accountCount: number) => ({
  cif_no: customer.cifNo, branch_code: customer.branch, customer_name: customer.name, customer_type: customer.type, risk_rating: customer.riskRating,
  customer_status: customer.status, email: customer.email, phone: customer.phone, opened_on: customer.openedOn, account_count: accountCount,
})

const customerName = (state: EngineState, cifNo: string): string => state.customers[cifNo]?.name ?? ''

export const accountRow = (state: EngineState, account: Account) => ({
  account_no: account.accountNo,
  cif_no: account.cifNo,
  customer_name: customerName(state, account.cifNo),
  branch_code: account.branch,
  product_code: account.productCode,
  product_kind: productOf(account).kind,
  control_gl: controlGl(account),
  currency: account.currency,
  account_status: account.status,
  restriction: account.restriction,
  ledger_balance: account.ledgerBalance,
  hold_balance: formatMoney(isTransactional(account) ? holdBalance(state, account.accountNo) : 0n),
  available_balance: formatMoney(availableBalance(state, account)),
  accrued_interest: account.accruedInterest,
  accrued_posted: account.accruedPosted,
  opened_on: account.openedOn,
  closed_on: account.closedOn,
  last_customer_txn_on: account.lastCustomerTxnOn,
  reactivated_on: account.reactivatedOn,
})

export const holdRow = (hold: Hold) => ({
  hold_id: hold.holdId, account_no: hold.accountNo, amount: hold.amount, reason: hold.reason, hold_status: hold.status,
  placed_by: hold.placedBy, placed_at: hold.placedAt, released_by: hold.releasedBy, released_at: hold.releasedAt,
})

export const journalRow = (state: EngineState, journal: Journal) => {
  const { amount, currency } = journalAmount(journal)
  const reversedBy = state.reversals[journal.reference] ?? null
  return {
    journal_no: journal.no,
    reference: journal.reference,
    txn_code: journal.txnCode,
    business_date: journal.businessDate,
    value_date: journal.valueDate,
    origin_branch: journal.originBranch,
    channel: journal.channel,
    maker: journal.maker,
    checker: journal.checker,
    narrative: journal.narrative,
    request_key: journal.requestKey,
    reversal_of: journal.reversalOf,
    reversed_by: reversedBy,
    journal_status: reversedBy === null ? 'POSTED' as const : 'REVERSED' as const,
    posted_at: journal.postedAt,
    amount: formatMoney(amount),
    currency,
    line_count: journal.lines.length,
    approval_id: journal.approvalId,
    correlation_id: journal.correlationId,
  }
}

export const journalLineRow = (journal: Journal, line: JournalLine, position: number) => ({
  journal_no: journal.no,
  reference: journal.reference,
  line_no: position + 1,
  txn_code: journal.txnCode,
  business_date: journal.businessDate,
  branch_code: line.branch,
  gl_code: line.gl,
  account_no: line.accountNo,
  currency: line.currency,
  dr_cr: line.drCr,
  amount: line.amount,
  balance_after: line.balanceAfter,
  posted_at: journal.postedAt,
})

export const approvalRow = (approval: Approval) => ({
  approval_id: approval.approvalId,
  operation: approval.operation,
  channel: approval.channel,
  origin_branch: approval.originBranch,
  maker: approval.maker,
  checker: approval.checker,
  approval_status: approval.status,
  policy_reason: approval.policyReason,
  amount: approval.amount,
  currency: approval.currency,
  payload_json: JSON.stringify(approval.payload),
  request_summary: approval.summary,
  business_date: approval.businessDate,
  requested_at: approval.requestedAt,
  decided_at: approval.decidedAt,
  decision_reason: approval.decisionReason,
  reference: approval.reference,
})

export const requestRow = (requestKey: string, stored: StoredResult) => ({
  request_key: requestKey, user_id: stored.userId, operation: stored.operation, channel: stored.channel, business_date: stored.businessDate,
  result_json: JSON.stringify(stored.result), created_at: stored.createdAt,
})

export const tillRow = (till: Till) => ({
  till_id: till.tillId, user_id: till.userId, branch_code: till.branch, business_date: till.businessDate, currency: till.currency,
  opening_amount: till.opening, cash_in: till.cashIn, cash_out: till.cashOut, expected_amount: formatMoney(expectedCash(till)),
  counted_amount: till.counted, difference_amount: till.difference, till_status: till.status, opened_at: till.openedAt, closed_at: till.closedAt, closed_by: till.closedBy,
})

export const termDepositRow = (state: EngineState, deposit: TermDeposit) => {
  const account = state.accounts[deposit.accountNo]
  return {
    account_no: deposit.accountNo,
    cif_no: account?.cifNo ?? '',
    customer_name: customerName(state, account?.cifNo ?? ''),
    branch_code: account?.branch ?? '',
    product_code: account?.productCode ?? '',
    linked_account_no: deposit.linkedAccountNo,
    principal: deposit.principal,
    rate: deposit.rate,
    term_months: deposit.termMonths,
    start_date: deposit.startDate,
    maturity_date: deposit.maturityDate,
    instruction: deposit.instruction,
    td_status: deposit.status,
    accrued_posted: account?.accruedPosted ?? '0.00',
    rollover_count: deposit.rolloverCount,
  }
}

export const loanRow = (state: EngineState, loan: Loan) => {
  const account = state.accounts[loan.accountNo]
  const due = loan.instalments.filter((item) => item.status === 'DUE')
  return {
    account_no: loan.accountNo,
    cif_no: account?.cifNo ?? '',
    customer_name: customerName(state, account?.cifNo ?? ''),
    branch_code: account?.branch ?? '',
    product_code: account?.productCode ?? '',
    settlement_account_no: loan.settlementAccountNo,
    principal: loan.principal,
    outstanding: account?.ledgerBalance ?? '0.00',
    rate: loan.rate,
    penalty_rate: loan.penaltyRate,
    term_months: loan.termMonths,
    start_date: loan.startDate,
    payment: loan.payment,
    loan_status: loan.status,
    due_count: due.length,
    oldest_due_date: due[0]?.dueDate ?? null,
  }
}

export const loanInstalmentRow = (accountNo: string, item: Instalment) => ({
  account_no: accountNo, instalment_no: item.number, due_date: item.dueDate, principal: item.principal, interest: item.interest, penalty: item.penalty,
  instalment_status: item.status, recognised_on: item.recognisedOn, paid_on: item.paidOn, paid_reference: item.paidReference,
})

export const paymentOrderRow = (order: PaymentOrder) => ({
  order_id: order.orderId, rail: order.rail, account_no: order.accountNo, to_bank: order.toBank, to_account_no: order.toAccountNo, beneficiary_name: order.beneficiaryName,
  amount: order.amount, fee: order.fee, order_status: order.status, reference: order.reference, settlement_reference: order.settlementReference,
  business_date: order.businessDate, maker: order.maker, created_at: order.createdAt, resolved_at: order.resolvedAt, adapter_message: order.adapterMessage,
})

export const virtualAccountRow = (state: EngineState, item: VirtualAccount) => ({
  va_no: item.vaNo, va_name: item.name, account_no: item.accountNo, customer_name: customerName(state, state.accounts[item.accountNo]?.cifNo ?? ''), va_status: item.status,
})

export const billerRow = (item: { billerCode: string; name: string }) => ({ biller_code: item.billerCode, biller_name: item.name })
export const merchantRow = (item: { merchantId: string; name: string; city: string }) => ({ merchant_id: item.merchantId, merchant_name: item.name, city: item.city })

export const suspenseRow = (item: SuspenseItem) => ({
  suspense_id: item.suspenseId, rail: item.rail, to_account_no: item.toAccountNo, amount: item.amount, currency: item.currency, reason: item.reason,
  sender_bank: item.senderBank, sender_name: item.senderName, suspense_status: item.status, reference: item.reference, resolution_reference: item.resolutionReference,
  business_date: item.businessDate, created_at: item.createdAt, resolved_at: item.resolvedAt,
})

export const fxRateRow = (rate: FxRate) => ({ currency: rate.currency, rate_date: rate.rateDate, buy_rate: rate.buy, mid_rate: rate.mid, sell_rate: rate.sell })

export const batchRunRow = (run: BatchRun) => ({
  run_id: run.runId, batch_kind: run.kind, business_date: run.businessDate, run_status: run.status, started_by: run.startedBy, started_at: run.startedAt,
  completed_at: run.completedAt, attempt_count: run.attemptCount, error_detail: run.errorDetail,
})

export const batchStepRow = (runId: string, step: BatchStep) => ({
  run_id: runId, step_no: step.number, step_name: step.name, step_status: step.status, item_count: step.itemCount, journal_count: step.journalCount,
  attempt_count: step.attemptCount, started_at: step.startedAt, completed_at: step.completedAt, error_detail: step.errorDetail,
})

export const reconRunRow = (run: ReconRun) => ({
  recon_id: run.reconId, business_date: run.businessDate, run_at: run.runAt, triggered_by: run.triggeredBy, overall_result: run.overall,
})

export const reconCheckRow = (reconId: string, check: ReconCheck, position: number) => ({
  recon_id: reconId, check_no: position + 1, check_code: check.code, check_result: check.result, difference: check.difference, detail: check.detail,
})

export const exceptionRow = (item: OperationalException) => ({
  exception_id: item.exceptionId, exception_type: item.type, business_date: item.businessDate, branch_code: item.branch, amount: item.amount, currency: item.currency,
  source_ref: item.sourceRef, detail: item.detail, exception_status: item.status, opened_at: item.openedAt, resolved_by: item.resolvedBy, resolved_at: item.resolvedAt,
  resolution_note: item.resolutionNote,
})

export const riskFlagRow = (flag: RiskFlag) => ({
  flag_id: flag.flagId, rule_code: flag.rule, reference: flag.reference, account_no: flag.accountNo, cif_no: flag.cifNo, amount: flag.amount, business_date: flag.businessDate,
  flag_status: flag.status, detail: flag.detail, created_at: flag.createdAt, disposed_by: flag.disposedBy, disposed_at: flag.disposedAt, disposition_note: flag.note,
})

/** Views store a flag as text. The REST contract shows it as a boolean. */
const flag = (value: boolean): 'Y' | 'N' => (value ? 'Y' : 'N')

export const auditRow = (record: AuditRecord) => ({
  audit_no: record.no, occurred_at: record.occurredAt, business_date: record.businessDate, user_id: record.userId, role_code: record.role, branch_code: record.branch,
  channel: record.channel, operation: record.operation, request_key: record.requestKey, outcome: record.outcome, replayed: flag(record.replayed), error_code: record.errorCode, reference: record.reference,
  approval_id: record.approvalId, correlation_id: record.correlationId, payload_digest: record.payloadDigest, execution_ms: record.executionMs,
})

export const auditSealRow = (seal: AuditSeal) => ({
  business_date: seal.businessDate, record_count: seal.recordCount, first_audit_no: seal.firstAuditNo, last_audit_no: seal.lastAuditNo, digest: seal.digest,
  previous_digest: seal.previousDigest, sealed_at: seal.sealedAt,
})

export const parameterRow = (parameter: Parameter) => ({
  parameter_key: parameter.key, parameter_value: parameter.value, parameter_type: parameter.type, min_value: parameter.min, max_value: parameter.max, description: parameter.description,
  updated_by: parameter.updatedBy, updated_at: parameter.updatedAt,
})

export const glMovementRow = (key: string, debit: Minor, credit: Minor) => {
  const [businessDate = '', branch = '', gl = '', currency = ''] = key.split('/')
  return { business_date: businessDate, branch_code: branch, gl_code: gl, currency, debit_total: formatMoney(debit), credit_total: formatMoney(credit) }
}

export const glSnapshotRow = (businessDate: string, kind: string, key: string, balance: string) => {
  const [branch = '', gl = '', currency = ''] = key.split('/')
  return { business_date: businessDate, batch_kind: kind, branch_code: branch, gl_code: gl, currency, closing_balance: balance }
}

export type UserRow = ReturnType<typeof userRow>
export type BusinessDayRow = ReturnType<typeof businessDayRow>
export type CustomerRow = ReturnType<typeof customerRow>
export type AccountRow = ReturnType<typeof accountRow>
export type HoldRow = ReturnType<typeof holdRow>
export type JournalRow = ReturnType<typeof journalRow>
export type JournalLineRow = ReturnType<typeof journalLineRow>
export type ApprovalRow = ReturnType<typeof approvalRow>
export type RequestRow = ReturnType<typeof requestRow>
export type TillRow = ReturnType<typeof tillRow>
export type TermDepositRow = ReturnType<typeof termDepositRow>
export type LoanRow = ReturnType<typeof loanRow>
export type LoanInstalmentRow = ReturnType<typeof loanInstalmentRow>
export type PaymentOrderRow = ReturnType<typeof paymentOrderRow>
export type VirtualAccountRow = ReturnType<typeof virtualAccountRow>
export type BillerRow = ReturnType<typeof billerRow>
export type MerchantRow = ReturnType<typeof merchantRow>
export type SuspenseRow = ReturnType<typeof suspenseRow>
export type FxRateRow = ReturnType<typeof fxRateRow>
export type BatchRunRow = ReturnType<typeof batchRunRow>
export type BatchStepRow = ReturnType<typeof batchStepRow>
export type ReconRunRow = ReturnType<typeof reconRunRow>
export type ReconCheckRow = ReturnType<typeof reconCheckRow>
export type ExceptionRow = ReturnType<typeof exceptionRow>
export type RiskFlagRow = ReturnType<typeof riskFlagRow>
export type AuditRow = ReturnType<typeof auditRow>
export type AuditSealRow = ReturnType<typeof auditSealRow>
export type ParameterRow = ReturnType<typeof parameterRow>
export type GlMovementRow = ReturnType<typeof glMovementRow>
export type GlSnapshotRow = ReturnType<typeof glSnapshotRow>
