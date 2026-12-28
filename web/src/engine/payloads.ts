/** Payload types per operation, matching catalog/operations.json after shape validation. */
import type { BatchKind, DrCr, Instruction, Restriction } from './types'

export interface PayrollLine {
  readonly accountNo: string
  readonly amount: string
}

export interface GlJournalLine {
  readonly branch: string
  readonly gl: string
  readonly currency: string
  readonly drCr: DrCr
  readonly amount: string
}

export type RiskRating = 'LOW' | 'MEDIUM' | 'HIGH'
export type OutgoingRail = 'BIFAST' | 'SKNBI' | 'RTGS'

export interface Payloads {
  CIF_CREATE: { name: string; type: 'INDIVIDUAL' | 'CORPORATE'; branch: string; riskRating: RiskRating; email?: string; phone?: string }
  CIF_UPDATE: { cifNo: string; name?: string; riskRating?: RiskRating; email?: string; phone?: string; status?: 'ACTIVE' | 'INACTIVE' }
  ACCOUNT_OPEN: { cifNo: string; productCode: string; branch: string; currency: string }
  ACCOUNT_RESTRICT: { accountNo: string; restriction: Restriction; reason: string }
  ACCOUNT_REACTIVATE: { accountNo: string; reason: string }
  ACCOUNT_CLOSE: { accountNo: string; payoutAccountNo?: string; reason: string }
  HOLD_PLACE: { accountNo: string; amount: string; reason: string }
  HOLD_RELEASE: { holdId: string }
  VA_OPEN: { accountNo: string; name: string }
  VA_CLOSE: { vaNo: string }
  TILL_OPEN: { amount: string }
  TILL_CLOSE: { countedAmount: string; tellerId?: string }
  CASH_DEPOSIT: { accountNo: string; amount: string; narrative?: string }
  CASH_WITHDRAWAL: { accountNo: string; amount: string; narrative?: string }
  ATM_WITHDRAWAL: { accountNo: string; amount: string; terminalId: string }
  TRANSFER_INTERNAL: { fromAccountNo: string; toAccountNo: string; amount: string; narrative?: string }
  REVERSAL: { reference: string; reason: string }
  VA_PAYMENT: { vaNo: string; fromAccountNo: string; amount: string }
  BILL_PAYMENT: { billerCode: string; billReference: string; fromAccountNo: string; amount: string }
  PAYROLL_BATCH: { fromAccountNo: string; batchName: string; lines: readonly PayrollLine[] }
  QRIS_PAYMENT: { merchantId: string; fromAccountNo: string; amount: string }
  EXTERNAL_TRANSFER: { rail: OutgoingRail; fromAccountNo: string; toBank: string; toAccountNo: string; beneficiaryName: string; amount: string }
  ORDER_RESOLVE: { orderId: string; outcome: 'SETTLED' | 'REJECTED' }
  INCOMING_CREDIT: { rail: OutgoingRail; toAccountNo: string; amount: string; senderBank: string; senderName: string }
  SUSPENSE_RESOLVE: { suspenseId: string; action: 'CREDIT_ACCOUNT' | 'RETURN'; accountNo?: string }
  TD_OPEN: { fromAccountNo: string; productCode: string; amount: string; instruction: Instruction }
  TD_BREAK: { accountNo: string; reason: string }
  TD_INSTRUCTION: { accountNo: string; instruction: Instruction }
  LOAN_ORIGINATE: { cifNo: string; productCode: string; principal: string; termMonths: number; settlementAccountNo: string }
  LOAN_REPAY: { loanAccountNo: string; fromAccountNo: string }
  LOAN_PAYOFF: { loanAccountNo: string; fromAccountNo: string }
  FX_DEAL: { fromAccountNo: string; toAccountNo: string; foreignAmount: string }
  FX_RATE_SET: { currency: string; rateDate: string; buy: string; mid: string; sell: string }
  GL_JOURNAL: { narrative: string; lines: readonly GlJournalLine[] }
  BATCH_RUN: { kind: BatchKind; businessDate: string; failAtStep?: string }
  RECONCILE: Record<string, never>
  EXCEPTION_RESOLVE: { exceptionId: string; note: string }
  RISK_DISPOSITION: { flagId: string; disposition: 'CLEARED' | 'ESCALATED'; note: string }
  PARAMETER_UPDATE: { key: string; value: string; reason: string }
  APPROVE: { approvalId: string }
  REJECT: { approvalId: string; reason: string }
}

export type OperationCode = keyof Payloads
