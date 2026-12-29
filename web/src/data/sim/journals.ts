import * as queries from '@/engine/queries'
import { permissionsOf } from '../catalog'
import type { Journal, JournalDetail, JournalEvent, JournalLine } from '../contract'
import { riskFlagShape } from './control'
import { needs, type SimReads } from './reads'
import { found, pageOfRecords, shapeOf, toRecord } from './shape'

export const journalShape = shapeOf<Journal>({
  reference: 'reference',
  txnCode: 'txn_code',
  businessDate: 'business_date',
  valueDate: 'value_date',
  originBranch: 'origin_branch',
  channel: 'channel',
  maker: 'maker',
  checker: 'checker',
  narrative: 'narrative',
  status: 'journal_status',
  reversalOf: 'reversal_of',
  reversedBy: 'reversed_by',
  amount: 'amount',
  currency: 'currency',
  lineCount: 'line_count',
  postedAt: 'posted_at',
})

const lineShape = shapeOf<JournalLine>({
  lineNo: 'line_no',
  branch: 'branch_code',
  gl: 'gl_code',
  glName: 'gl_name',
  accountNo: 'account_no',
  currency: 'currency',
  drCr: 'dr_cr',
  amount: 'amount',
  balanceAfter: 'balance_after',
})

/** That a journal was flagged is open to everyone who reads it. By which rule is not. */
const withoutRule = (event: JournalEvent): JournalEvent => (event.type === 'RISK_FLAGGED' ? { ...event, detail: null } : event)

export const journalReads: SimReads<'journals' | 'journals/{reference}'> = {
  journals: { access: needs('journal:read'), run: ({ state }, { page, size, ...filter }) => pageOfRecords(journalShape, queries.journals(state, filter), { page, size }) },
  'journals/{reference}': {
    access: needs('journal:read'),
    run: ({ state, user }, { reference }) => {
      const { journal, lines, events, riskFlags, ...rest } = found(queries.journalDetail(state, reference), 'JOURNAL_NOT_FOUND')
      const seesRisk = permissionsOf(user.role).includes('risk:read')
      return {
        ...toRecord(journalShape, journal),
        requestKey: journal.request_key,
        approvalId: journal.approval_id,
        correlationId: journal.correlation_id,
        ...rest,
        lines: lines.map((line) => toRecord(lineShape, line)),
        events: seesRisk ? events : events.map(withoutRule),
        riskFlags: seesRisk ? riskFlags.map((flag) => toRecord(riskFlagShape, flag)) : null,
      } as JournalDetail
    },
  },
}
