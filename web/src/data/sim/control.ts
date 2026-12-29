import branchFile from '@contracts/catalog/branches.json'
import calendarFile from '@contracts/catalog/calendar.json'
import currencyFile from '@contracts/catalog/currencies.json'
import errorFile from '@contracts/catalog/errors.json'
import limitFile from '@contracts/catalog/limits.json'
import operationFile from '@contracts/catalog/operations.json'
import productFile from '@contracts/catalog/products.json'
import roleFile from '@contracts/catalog/roles.json'
import txnFile from '@contracts/catalog/txn-codes.json'
import { isManualJournal } from '@/engine/handlers/shared'
import { findJournal } from '@/engine/journal'
import * as queries from '@/engine/queries'
import type { EngineState } from '@/engine/types'
import { approverRolesOf } from '../catalog'
import { ClientFailure } from '../client'
import type { Approval, ApprovalDetail, DataOf, ReconRun, Schemas } from '../contract'
import { needs, type SimContext, type SimReads } from './reads'
import { found, pageOf, pageOfRecords, shapeOf, toRecord, type PageParams } from './shape'

const approvalShape = shapeOf<Approval>({
  approvalId: 'approval_id',
  operation: 'operation',
  summary: 'request_summary',
  channel: 'channel',
  originBranch: 'origin_branch',
  maker: 'maker',
  checker: 'checker',
  status: 'approval_status',
  policyReason: 'policy_reason',
  amount: 'amount',
  currency: 'currency',
  businessDate: 'business_date',
  requestedAt: 'requested_at',
  decidedAt: 'decided_at',
  decisionReason: 'decision_reason',
  reference: 'reference',
})

export const riskFlagShape = shapeOf<Schemas['RiskFlag']>({
  flagId: 'flag_id',
  rule: 'rule_code',
  reference: 'reference',
  accountNo: 'account_no',
  cifNo: 'cif_no',
  amount: 'amount',
  businessDate: 'business_date',
  status: 'flag_status',
  detail: 'detail',
  createdAt: 'created_at',
  disposedBy: 'disposed_by',
  disposedAt: 'disposed_at',
  dispositionNote: 'disposition_note',
})

const exceptionShape = shapeOf<Schemas['Exception']>({
  exceptionId: 'exception_id',
  type: 'exception_type',
  businessDate: 'business_date',
  branch: 'branch_code',
  amount: 'amount',
  currency: 'currency',
  sourceRef: 'source_ref',
  detail: 'detail',
  status: 'exception_status',
  openedAt: 'opened_at',
  resolvedBy: 'resolved_by',
  resolvedAt: 'resolved_at',
  resolutionNote: 'resolution_note',
})

const auditShape = shapeOf<Omit<Schemas['AuditRecord'], 'replayed'>>({
  auditNo: 'audit_no',
  occurredAt: 'occurred_at',
  businessDate: 'business_date',
  userId: 'user_id',
  role: 'role_code',
  branch: 'branch_code',
  channel: 'channel',
  operation: 'operation',
  requestKey: 'request_key',
  outcome: 'outcome',
  errorCode: 'error_code',
  reference: 'reference',
  approvalId: 'approval_id',
  correlationId: 'correlation_id',
  payloadDigest: 'payload_digest',
  executionMs: 'execution_ms',
})

function auditPage(rows: ReturnType<typeof queries.auditRecords>, paging: PageParams): DataOf<'audit'> {
  const { items, ...rest } = pageOf(rows, paging)
  return { ...rest, items: items.map((row) => ({ ...toRecord(auditShape, row), replayed: row.replayed === 'Y' })) }
}

const sealShape = shapeOf<Schemas['AuditSeal']>({ businessDate: 'business_date', recordCount: 'record_count', firstAuditNo: 'first_audit_no', lastAuditNo: 'last_audit_no', digest: 'digest', previousDigest: 'previous_digest', sealedAt: 'sealed_at' })
const runShape = shapeOf<Omit<Schemas['BatchRun'], 'durationMs'>>({ runId: 'run_id', kind: 'batch_kind', businessDate: 'business_date', status: 'run_status', startedBy: 'started_by', startedAt: 'started_at', completedAt: 'completed_at', attemptCount: 'attempt_count', errorDetail: 'error_detail' })
const stepShape = shapeOf<Omit<Schemas['BatchStep'], 'durationMs'>>({ stepNo: 'step_no', step: 'step_name', status: 'step_status', itemCount: 'item_count', journalCount: 'journal_count', attemptCount: 'attempt_count', startedAt: 'started_at', completedAt: 'completed_at', errorDetail: 'error_detail' })
const reconShape = shapeOf<Omit<ReconRun, 'checks'>>({ reconId: 'recon_id', businessDate: 'business_date', runAt: 'run_at', triggeredBy: 'triggered_by', result: 'overall_result' })
const checkShape = shapeOf<ReconRun['checks'][number]>({ checkNo: 'check_no', check: 'check_code', result: 'check_result', difference: 'difference', detail: 'detail' })

const parameterShape = shapeOf<Schemas['ParameterValueSet']['parameters'][number]>({ key: 'parameter_key', value: 'parameter_value', type: 'parameter_type', min: 'min_value', max: 'max_value', description: 'description', updatedBy: 'updated_by', updatedAt: 'updated_at' })

const duration = ({ started_at, completed_at }: { started_at: string | null; completed_at: string | null }) => (started_at && completed_at ? Date.parse(completed_at) - Date.parse(started_at) : null)
const run = (row: ReturnType<typeof queries.batchRuns>[number]) => ({ ...toRecord(runShape, row), durationMs: duration(row) })
const ownOnly = ({ seesAll, user }: SimContext) => (seesAll ? undefined : user.userId)

const PARAMETER_SETS: Record<string, object> = {
  branches: branchFile,
  currencies: currencyFile,
  products: productFile,
  limits: { roleAuthority: limitFile.roleAuthority, tillDifferenceAuthority: limitFile.tillDifferenceAuthority, channelLimits: limitFile.channelLimits, rails: limitFile.rails },
  fees: { fees: limitFile.fees },
  calendar: calendarFile,
  roles: roleFile,
  operations: operationFile,
  errors: errorFile,
  'txn-codes': txnFile,
}

function parameterSet(state: EngineState, set: string): DataOf<'params/{set}'> {
  const values = () => ({ parameters: queries.parameters(state).map((row) => toRecord(parameterShape, row)) })
  const body = set === 'parameters' ? values() : PARAMETER_SETS[set]
  if (!body) throw new ClientFailure('REFUSED', 'VALIDATION_FAILED')
  return { set, ...body } as unknown as DataOf<'params/{set}'>
}

/** The reversal of a manual journal belongs to finance, every other reversal to the other roles. */
function deciders(state: EngineState, operation: string, payload: { reference?: unknown }): readonly string[] {
  const roles = approverRolesOf(operation)
  if (operation !== 'REVERSAL') return roles
  const manual = isManualJournal(findJournal(state, String(payload.reference)))
  return roles.filter((role) => (role === 'FINANCE') === manual)
}

export const controlReads: SimReads<'approvals' | 'approvals/{approvalId}' | 'recon/runs' | 'recon/exceptions' | 'risk/flags' | 'audit' | 'audit/seals' | 'batch/runs' | 'batch/runs/{runId}' | 'params/{set}'> = {
  approvals: {
    access: { any: ['approval:read'], own: 'journal:read' },
    run: (context, { status, ...paging }) => pageOfRecords(approvalShape, queries.approvals(context.state, { status, maker: ownOnly(context) }), paging),
  },
  'approvals/{approvalId}': {
    access: { any: ['approval:read'], own: 'journal:read' },
    run: (context, { approvalId }) => {
      const row = found(queries.approval(context.state, approvalId), 'APPROVAL_NOT_FOUND')
      if (!context.seesAll && row.maker !== context.user.userId) throw new ClientFailure('NOT_FOUND', 'APPROVAL_NOT_FOUND')
      const payload = JSON.parse(row.payload_json) as ApprovalDetail['payload']
      return { ...toRecord(approvalShape, row), payload, approverRoles: deciders(context.state, row.operation, payload) } as ApprovalDetail
    },
  },
  'recon/runs': {
    access: needs('recon:read'),
    run: ({ state }, paging) => {
      const { items, ...rest } = pageOf(queries.reconRuns(state), paging)
      return { ...rest, items: items.map((item) => ({ ...toRecord(reconShape, item.run), checks: item.checks.map((check) => toRecord(checkShape, check)) })) }
    },
  },
  'recon/exceptions': { access: needs('recon:read'), run: ({ state }, { status, ...paging }) => pageOfRecords(exceptionShape, queries.exceptions(state, { status }), paging) },
  'risk/flags': { access: needs('risk:read'), run: ({ state }, { status, ...paging }) => pageOfRecords(riskFlagShape, queries.riskFlags(state, { status }), paging) },
  audit: { access: needs('audit:read'), run: ({ state }, { page, size, ...filter }) => auditPage(queries.auditRecords(state, filter), { page, size }) },
  'audit/seals': { access: needs('audit:read'), run: ({ state }, paging) => pageOfRecords(sealShape, queries.auditSeals(state), paging) },
  'batch/runs': {
    access: needs('batch:read'),
    run: ({ state }, paging) => {
      const { items, ...rest } = pageOf(queries.batchRuns(state), paging)
      return { ...rest, items: items.map(run) }
    },
  },
  'batch/runs/{runId}': {
    access: needs('batch:read'),
    run: ({ state }, { runId }) => {
      const batch = found(queries.batchRun(state, runId), 'NOT_FOUND')
      return { ...run(batch.run), steps: batch.steps.map((step) => ({ ...toRecord(stepShape, step), durationMs: duration(step) })) }
    },
  },
  'params/{set}': { access: needs('params:read'), run: ({ state }, { set }) => parameterSet(state, set) },
}
