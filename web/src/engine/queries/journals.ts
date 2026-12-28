/** Journals with filters, the journal inspector with its timeline, and account statements. */
import { glAccounts, txnCodes } from '../catalog'
import { findJournal } from '../journal'
import { type Minor, formatMoney, parseMoney } from '../money'
import { signedForAccount } from '../state'
import type { EngineState, Journal } from '../types'
import { type JournalLineRow, type JournalRow, journalLineRow, journalRow, riskFlagRow } from './rows'

export interface JournalFilter {
  readonly businessDate?: string
  readonly branch?: string
  readonly txnCode?: string
  readonly channel?: string
  readonly status?: string
  readonly reference?: string
  readonly accountNo?: string
  readonly maker?: string
}

export interface JournalEvent {
  readonly at: string
  readonly type: 'REQUESTED' | 'APPROVED' | 'POSTED' | 'ORDER_SENT' | 'ORDER_SETTLED' | 'ORDER_REJECTED' | 'ORDER_IN_DOUBT' | 'RISK_FLAGGED' | 'REVERSED'
  readonly user: string | null
  readonly reference: string | null
  readonly detail: string | null
}

function accepts(journal: Journal, filter: JournalFilter, reversed: boolean): boolean {
  const checks: readonly [string | undefined, string][] = [
    [filter.businessDate, journal.businessDate], [filter.branch, journal.originBranch], [filter.txnCode, journal.txnCode], [filter.channel, journal.channel],
    [filter.reference, journal.reference], [filter.maker, journal.maker], [filter.status, reversed ? 'REVERSED' : 'POSTED'],
  ]
  return checks.every(([wanted, actual]) => wanted === undefined || wanted === actual)
    && (filter.accountNo === undefined || journal.lines.some((line) => line.accountNo === filter.accountNo))
}

/** Newest first. */
export function journals(state: EngineState, filter: JournalFilter = {}): JournalRow[] {
  const rows: JournalRow[] = []
  for (let index = state.journals.length - 1; index >= 0; index -= 1) {
    const journal = state.journals[index] as Journal
    if (accepts(journal, filter, state.reversals[journal.reference] !== undefined)) rows.push(journalRow(state, journal))
  }
  return rows
}

function orderEvents(state: EngineState, journal: Journal): { orderId: string | null; events: JournalEvent[] } {
  const order = Object.values(state.orders).find((item) => item.reference === journal.reference || item.settlementReference === journal.reference)
  if (!order) return { orderId: null, events: [] }
  const { orderId } = order
  const events: JournalEvent[] = [{ at: order.createdAt, type: 'ORDER_SENT', user: null, reference: orderId, detail: `${order.rail} to ${order.toBank} ${order.toAccountNo}` }]
  const doubt = Object.values(state.exceptions).find((item) => item.type === 'RAIL_TIMEOUT' && item.sourceRef === orderId)
  if (doubt) events.push({ at: doubt.openedAt, type: 'ORDER_IN_DOUBT', user: null, reference: orderId, detail: doubt.detail })
  if (order.resolvedAt !== null) {
    const type = order.status === 'SETTLED' ? 'ORDER_SETTLED' : 'ORDER_REJECTED'
    events.push({ at: order.resolvedAt, type, user: doubt?.resolvedBy ?? null, reference: orderId, detail: order.adapterMessage })
  }
  return { orderId, events }
}

function timeline(state: EngineState, journal: Journal): JournalEvent[] {
  const events: JournalEvent[] = []
  const approval = journal.approvalId === null ? undefined : state.approvals[journal.approvalId]
  if (approval) {
    events.push({ at: approval.requestedAt, type: 'REQUESTED', user: approval.maker, reference: approval.approvalId, detail: approval.summary })
    if (approval.decidedAt !== null) events.push({ at: approval.decidedAt, type: 'APPROVED', user: approval.checker, reference: approval.approvalId, detail: null })
  }
  events.push({ at: journal.postedAt, type: 'POSTED', user: journal.maker, reference: journal.reference, detail: journal.narrative })
  for (const flag of Object.values(state.riskFlags)) {
    if (flag.reference === journal.reference) events.push({ at: flag.createdAt, type: 'RISK_FLAGGED', user: null, reference: flag.flagId, detail: flag.rule })
  }
  events.push(...orderEvents(state, journal).events)
  const reversedBy = state.reversals[journal.reference]
  const reversal = reversedBy === undefined ? undefined : findJournal(state, reversedBy)
  if (reversal) events.push({ at: reversal.postedAt, type: 'REVERSED', user: reversal.maker, reference: reversal.reference, detail: reversal.narrative })
  // A stable sort keeps the logical order of events that share a timestamp.
  return events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

export interface JournalDetail {
  readonly journal: JournalRow
  readonly orderId: string | null
  /** The code allows a reversal and none exists. The command checks the remaining rules. */
  readonly reversible: boolean
  readonly lines: readonly (JournalLineRow & { readonly gl_name: string })[]
  readonly events: readonly JournalEvent[]
  readonly riskFlags: readonly ReturnType<typeof riskFlagRow>[]
}

export function journalDetail(state: EngineState, reference: string): JournalDetail | null {
  const journal = findJournal(state, reference)
  if (!journal) return null
  return {
    journal: journalRow(state, journal),
    orderId: orderEvents(state, journal).orderId,
    reversible: txnCodes.get(journal.txnCode)?.reversible === true && state.reversals[reference] === undefined,
    lines: journal.lines.map((line, position) => ({ ...journalLineRow(journal, line, position), gl_name: glAccounts.get(line.gl)?.name ?? '' })),
    events: timeline(state, journal),
    riskFlags: Object.values(state.riskFlags).filter((flag) => flag.reference === reference).map(riskFlagRow),
  }
}

export interface Totals {
  readonly debitAmount: string
  readonly creditAmount: string
  readonly debitCount: number
  readonly creditCount: number
}

export class TotalsCounter {
  private debit = 0n
  private credit = 0n
  private debits = 0
  private credits = 0

  add(drCr: string, amount: Minor): void {
    if (drCr === 'D') {
      this.debit += amount
      this.debits += 1
    } else {
      this.credit += amount
      this.credits += 1
    }
  }

  get value(): Totals {
    return { debitAmount: formatMoney(this.debit), creditAmount: formatMoney(this.credit), debitCount: this.debits, creditCount: this.credits }
  }
}

type StatementLine = JournalLineRow & { readonly narrative: string; readonly channel: string }

export interface Statement {
  readonly accountNo: string
  readonly from: string
  readonly to: string
  readonly opening: string
  readonly closing: string
  readonly totals: Totals
  readonly lines: readonly StatementLine[]
}

/** Whole business dates, both ends included. Balances are recomputed from the lines, not copied. */
export function statement(state: EngineState, accountNo: string, range: { from?: string; to?: string } = {}): Statement | null {
  if (!state.accounts[accountNo]) return null
  const to = range.to ?? state.day.businessDate
  const from = range.from ?? `${to.slice(0, 7)}-01`
  const lines: StatementLine[] = []
  const totals = new TotalsCounter()
  let balance = 0n
  let opening = 0n
  for (const journal of state.journals) {
    if (journal.businessDate > to) continue
    journal.lines.forEach((line, position) => {
      if (line.accountNo !== accountNo) return
      const amount = parseMoney(line.amount)
      balance += signedForAccount(line.gl, line.drCr, amount)
      if (journal.businessDate < from) {
        opening = balance
        return
      }
      totals.add(line.drCr, amount)
      lines.push({ ...journalLineRow(journal, line, position), balance_after: formatMoney(balance), narrative: journal.narrative, channel: journal.channel })
    })
  }
  return { accountNo, from, to, opening: formatMoney(opening), closing: formatMoney(balance), totals: totals.value, lines }
}
