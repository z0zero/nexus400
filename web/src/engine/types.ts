/**
 * Engine state. Plain JSON data: money, rates and accruals are decimal strings, dates are ISO strings.
 * Everything is read-only at compile time; only a UnitOfWork changes it, so every change can be undone.
 */
import type { Rail } from './catalog'

export type DrCr = 'D' | 'C'
export type Lifecycle = 'ACTIVE' | 'INACTIVE' | 'DORMANT' | 'CLOSED'
export type Restriction = 'NONE' | 'DEBIT' | 'CREDIT' | 'ALL'
export type DayState = 'OPEN' | 'CLOSING' | 'CLOSED' | 'OPENING'
export type BatchKind = 'SOD' | 'EOD' | 'EOM' | 'EOY'
export type Instruction = 'PAYOUT' | 'ROLLOVER_PRINCIPAL' | 'ROLLOVER_ALL'
export type InstalmentStatus = 'SCHEDULED' | 'DUE' | 'PAID' | 'CANCELLED'
export type OrderStatus = 'SENT' | 'SETTLED' | 'REJECTED' | 'IN_DOUBT'
export type CommandStatus = 'POSTED' | 'PENDING_APPROVAL' | 'COMPLETED' | 'REJECTED' | 'FAILED'
export type FaultPoint = 'AFTER_DEBIT' | 'BEFORE_COMMIT' | 'AFTER_OUTGOING_COMMIT'
export type Dictionary<T> = Readonly<Record<string, T>>

export interface CommandRequest {
  readonly operation: string
  readonly channel: string
  readonly userId: string
  readonly requestKey: string | null
  readonly payload: Readonly<Record<string, unknown>>
  readonly correlationId?: string
}

export interface CommandError {
  readonly code: string
  readonly symbol: string
  readonly message: string
  readonly field: string | null
  readonly detail: string | null
}

export interface CommandResult {
  readonly status: CommandStatus
  readonly operation: string
  readonly requestKey: string | null
  readonly reference: string | null
  readonly approvalId: string | null
  readonly businessDate: string
  readonly executionMode: 'SIMULATION'
  readonly replayed: boolean
  readonly correlationId: string
  readonly attempts: number
  readonly error: CommandError | null
  readonly result: Readonly<Record<string, unknown>> | null
}

export interface User {
  readonly userId: string
  readonly name: string
  readonly role: string
  readonly branch: string
  readonly status: 'ACTIVE' | 'INACTIVE'
}

export interface Customer {
  readonly cifNo: string
  readonly branch: string
  readonly name: string
  readonly type: string
  readonly riskRating: string
  readonly status: string
  readonly email: string
  readonly phone: string
  readonly openedOn: string
}

export interface Account {
  readonly accountNo: string
  readonly cifNo: string
  readonly branch: string
  readonly productCode: string
  readonly currency: string
  readonly status: Lifecycle
  readonly restriction: Restriction
  readonly ledgerBalance: string
  readonly accruedInterest: string
  readonly accruedPosted: string
  readonly openedOn: string
  readonly closedOn: string | null
  readonly lastCustomerTxnOn: string | null
  readonly reactivatedOn: string | null
  /** Marker that keeps a repeated accrual step from accruing the same business date twice. */
  readonly accrualDate: string | null
}

export interface Hold {
  readonly holdId: string
  readonly accountNo: string
  readonly amount: string
  readonly reason: string
  readonly status: 'ACTIVE' | 'RELEASED'
  readonly placedBy: string
  readonly placedAt: string
  readonly releasedBy: string | null
  readonly releasedAt: string | null
}

export interface JournalLine {
  readonly branch: string
  readonly gl: string
  readonly accountNo: string | null
  readonly currency: string
  readonly drCr: DrCr
  readonly amount: string
  readonly balanceAfter: string | null
}

export interface Journal {
  readonly no: number
  readonly reference: string
  readonly txnCode: string
  readonly businessDate: string
  readonly valueDate: string
  readonly originBranch: string
  readonly channel: string
  readonly maker: string
  readonly checker: string | null
  readonly narrative: string
  readonly requestKey: string | null
  readonly reversalOf: string | null
  readonly approvalId: string | null
  readonly correlationId: string | null
  readonly tillId: string | null
  readonly postedAt: string
  readonly lines: readonly JournalLine[]
}

export interface Till {
  readonly tillId: string
  readonly userId: string
  readonly branch: string
  readonly businessDate: string
  readonly currency: string
  readonly opening: string
  readonly cashIn: string
  readonly cashOut: string
  readonly counted: string | null
  readonly difference: string | null
  readonly status: 'OPEN' | 'CLOSED'
  readonly openedAt: string
  readonly closedAt: string | null
}

export interface TermDeposit {
  readonly accountNo: string
  readonly linkedAccountNo: string
  readonly principal: string
  readonly rate: string
  readonly termMonths: number
  readonly startDate: string
  readonly maturityDate: string
  readonly instruction: Instruction
  readonly status: 'ACTIVE' | 'MATURED' | 'BROKEN'
  readonly rolloverCount: number
}

export interface Instalment {
  readonly number: number
  readonly dueDate: string
  readonly principal: string
  readonly interest: string
  readonly penalty: string | null
  readonly status: InstalmentStatus
  readonly recognisedOn: string | null
  readonly paidOn: string | null
  readonly paidReference: string | null
}

export interface Loan {
  readonly accountNo: string
  readonly settlementAccountNo: string
  readonly principal: string
  readonly rate: string
  readonly penaltyRate: string
  readonly termMonths: number
  readonly startDate: string
  readonly payment: string
  readonly status: 'ACTIVE' | 'PAID_OFF'
  readonly instalments: readonly Instalment[]
}

export interface Approval {
  readonly approvalId: string
  readonly operation: string
  readonly channel: string
  readonly originBranch: string
  readonly maker: string
  readonly checker: string | null
  readonly status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED'
  readonly policyReason: 'ALWAYS' | 'OVER_AUTHORITY'
  readonly amount: string | null
  readonly currency: string | null
  readonly payload: Readonly<Record<string, unknown>>
  readonly requestKey: string | null
  readonly summary: string
  readonly businessDate: string
  readonly requestedAt: string
  readonly decidedAt: string | null
  readonly decisionReason: string | null
  readonly reference: string | null
}

export interface PaymentOrder {
  readonly orderId: string
  readonly rail: Rail
  readonly accountNo: string
  readonly toBank: string
  readonly toAccountNo: string
  readonly beneficiaryName: string
  readonly amount: string
  readonly fee: string
  readonly status: OrderStatus
  readonly reference: string
  readonly settlementReference: string | null
  readonly businessDate: string
  readonly createdAt: string
  readonly resolvedAt: string | null
  readonly adapterMessage: string | null
}

export interface SuspenseItem {
  readonly suspenseId: string
  readonly rail: Rail
  readonly toAccountNo: string
  readonly amount: string
  readonly currency: string
  readonly reason: string
  readonly senderBank: string
  readonly senderName: string
  readonly status: 'OPEN' | 'CREDITED' | 'RETURNED'
  readonly reference: string
  readonly resolutionReference: string | null
  readonly businessDate: string
  readonly createdAt: string
  readonly resolvedAt: string | null
}

export interface OperationalException {
  readonly exceptionId: string
  readonly type: string
  readonly businessDate: string
  readonly branch: string | null
  readonly amount: string | null
  readonly currency: string | null
  readonly sourceRef: string | null
  readonly detail: string
  readonly status: 'OPEN' | 'RESOLVED'
  readonly openedAt: string
  readonly resolvedBy: string | null
  readonly resolvedAt: string | null
  readonly resolutionNote: string | null
}

export interface RiskFlag {
  readonly flagId: string
  readonly rule: string
  readonly reference: string
  readonly accountNo: string | null
  readonly cifNo: string | null
  readonly amount: string
  readonly businessDate: string
  readonly status: 'OPEN' | 'CLEARED' | 'ESCALATED'
  readonly detail: string
  readonly createdAt: string
  readonly disposedBy: string | null
  readonly disposedAt: string | null
  readonly note: string | null
}

export interface BatchStep {
  readonly number: number
  readonly name: string
  readonly status: 'PENDING' | 'COMPLETED' | 'FAILED'
  readonly itemCount: number
  readonly journalCount: number
  readonly attemptCount: number
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly errorDetail: string | null
}

export interface BatchRun {
  readonly runId: string
  readonly kind: BatchKind
  readonly businessDate: string
  readonly status: 'RUNNING' | 'COMPLETED' | 'FAILED'
  readonly startedBy: string
  readonly startedAt: string
  readonly completedAt: string | null
  readonly attemptCount: number
  readonly errorDetail: string | null
  readonly steps: readonly BatchStep[]
}

export interface ReconCheck {
  readonly code: string
  readonly result: 'PASS' | 'FAIL'
  readonly difference: string
  readonly detail: string | null
}

export interface ReconRun {
  readonly reconId: string
  readonly businessDate: string
  readonly runAt: string
  readonly triggeredBy: string
  readonly overall: 'PASS' | 'FAIL'
  readonly checks: readonly ReconCheck[]
}

export interface AuditRecord {
  readonly no: number
  readonly occurredAt: string
  readonly businessDate: string
  readonly userId: string
  readonly role: string
  readonly branch: string
  readonly channel: string
  readonly operation: string
  readonly requestKey: string | null
  readonly outcome: string
  readonly errorCode: string | null
  readonly reference: string | null
  readonly approvalId: string | null
  readonly correlationId: string
  readonly payloadDigest: string | null
  readonly executionMs: number
}

export interface AuditSeal {
  readonly businessDate: string
  readonly recordCount: number
  readonly firstAuditNo: number | null
  readonly lastAuditNo: number | null
  readonly digest: string
  readonly previousDigest: string | null
  readonly sealedAt: string
}

export interface Parameter {
  readonly key: string
  readonly value: string
  readonly type: string
  readonly description: string
  readonly updatedBy: string | null
  readonly updatedAt: string | null
}

export interface FxRate {
  readonly currency: string
  readonly rateDate: string
  readonly buy: string
  readonly mid: string
  readonly sell: string
}

export interface VirtualAccount {
  readonly vaNo: string
  readonly name: string
  readonly accountNo: string
  readonly status: string
}

export interface StoredResult {
  readonly fingerprint: string
  readonly userId: string
  readonly operation: string
  readonly channel: string
  readonly businessDate: string
  readonly createdAt: string
  readonly result: CommandResult
}

export interface Sequences {
  readonly journal: number
  readonly approval: number
  readonly order: number
  readonly suspense: number
  readonly exception: number
  readonly hold: number
  readonly riskFlag: number
  readonly batchRun: number
  readonly recon: number
  readonly till: number
  readonly audit: number
}

export interface EngineState {
  readonly day: { readonly businessDate: string; readonly state: DayState; readonly previousDate: string }
  readonly sequences: Sequences
  /** Highest customer sequence per branch and account sequence per branch and product class. */
  readonly numbering: Dictionary<number>
  /** Number of the last seeded journal; later journals were posted in this session. */
  readonly seedJournalNo: number
  readonly parameters: Dictionary<Parameter>
  readonly users: Dictionary<User>
  readonly customers: Dictionary<Customer>
  readonly accounts: Dictionary<Account>
  readonly holds: Dictionary<Hold>
  readonly tills: Dictionary<Till>
  readonly termDeposits: Dictionary<TermDeposit>
  readonly loans: Dictionary<Loan>
  readonly virtualAccounts: Dictionary<VirtualAccount>
  readonly billers: Dictionary<{ readonly billerCode: string; readonly name: string }>
  readonly merchants: Dictionary<{ readonly merchantId: string; readonly name: string; readonly city: string }>
  readonly fxRates: readonly FxRate[]
  readonly journals: readonly Journal[]
  /** Original reference to reversal reference. */
  readonly reversals: Dictionary<string>
  readonly approvals: Dictionary<Approval>
  readonly orders: Dictionary<PaymentOrder>
  readonly suspense: Dictionary<SuspenseItem>
  readonly exceptions: Dictionary<OperationalException>
  readonly riskFlags: Dictionary<RiskFlag>
  /** Customer debits by account, channel and business date. */
  readonly limitUsage: Dictionary<string>
  readonly requests: Dictionary<StoredResult>
  readonly batchRuns: Dictionary<BatchRun>
  readonly reconRuns: Dictionary<ReconRun>
  /** Closing balances by business date, then branch/gl/currency (debit minus credit). */
  readonly glSnapshots: Dictionary<Dictionary<string>>
  readonly audit: readonly AuditRecord[]
  readonly seals: readonly AuditSeal[]
}
