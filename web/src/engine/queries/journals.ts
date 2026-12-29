/** Journals with filters, the journal inspector with its timeline, and account statements. */
import { glAccounts, txnCodes } from '../catalog'
import { findJournal } from '../journal'
import { type Minor, formatMoney, parseMoney, sum } from '../money'
import { recordOf, signedForAccount } from '../state'
import type { EngineState, Journal, PaymentOrder } from '../types'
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

function orderOf(state: EngineState, { reference }: Journal): PaymentOrder | undefined {
  return Object.values(state.orders).find((order) => order.reference === reference || order.settlementReference === reference)
}

function requestEvents(state: EngineState, { approvalId }: Journal): JournalEvent[] {
  const approval = approvalId === null ? undefined : state.approvals[approvalId]
  if (!approval) return []
  const events: JournalEvent[] = [{ at: approval.requestedAt, type: 'REQUESTED', user: approval.maker, reference: approvalId, detail: approval.summary }]
  if (approval.decidedAt !== null) events.push({ at: approval.decidedAt, type: 'APPROVED', user: approval.checker, reference: approvalId, detail: null })
  return events
}

/** The order leaves for the rail and may stay without an answer. The doubt remains part of its history when it is resolved. */
function sendingEvents(state: EngineState, order: PaymentOrder): JournalEvent[] {
  const { orderId, createdAt, rail, toBank, toAccountNo } = order
  const doubt = Object.values(state.exceptions).find((item) => item.type === 'RAIL_TIMEOUT' && item.sourceRef === orderId)
  return [
    { at: createdAt, type: 'ORDER_SENT', user: null, reference: orderId, detail: `${rail} to ${toBank} ${toAccountNo}` },
    ...(doubt ? [{ at: doubt.openedAt, type: 'ORDER_IN_DOUBT', user: null, reference: orderId, detail: doubt.detail } as const] : []),
  ]
}

/** Nobody is named when the adapter answered. A person resolves an order with a request of their own, which someone else approves. */
function finalEvents(state: EngineState, { orderId, status, resolvedAt, settlementReference, adapterMessage }: PaymentOrder): JournalEvent[] {
  if (resolvedAt === null) return []
  const resolution = Object.values(state.approvals).find(({ operation, reference }) => operation === 'ORDER_RESOLVE' && reference === settlementReference)
  return [{ at: resolvedAt, type: status === 'SETTLED' ? 'ORDER_SETTLED' : 'ORDER_REJECTED', user: resolution?.checker ?? null, reference: orderId, detail: resolution ? null : adapterMessage }]
}

/** Ascending by time. Events are listed in the order in which things happen, and a stable sort keeps it for equal times. */
function timeline(state: EngineState, journal: Journal): JournalEvent[] {
  const order = orderOf(state, journal)
  const reversedBy = state.reversals[journal.reference]
  const reversal = reversedBy === undefined ? undefined : findJournal(state, reversedBy)
  const events: JournalEvent[] = [
    ...requestEvents(state, journal),
    { at: journal.postedAt, type: 'POSTED', user: journal.maker, reference: journal.reference, detail: journal.narrative },
    ...Object.values(state.riskFlags).filter((flag) => flag.reference === journal.reference)
      .map((flag): JournalEvent => ({ at: flag.createdAt, type: 'RISK_FLAGGED', user: null, reference: flag.flagId, detail: flag.rule })),
    ...(order ? sendingEvents(state, order) : []),
    ...(reversal ? [{ at: reversal.postedAt, type: 'REVERSED', user: reversal.maker, reference: reversal.reference, detail: reversal.narrative } as const] : []),
    ...(order ? finalEvents(state, order) : []),
  ]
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
    orderId: orderOf(state, journal)?.orderId ?? null,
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

type StatementLine = JournalLineRow & { readonly narrative: string | null; readonly channel: string }

export interface Statement {
  readonly accountNo: string
  readonly from: string
  readonly to: string
  readonly opening: string
  readonly closing: string
  readonly totals: Totals
  readonly lines: readonly StatementLine[]
}

/**
 * Whole business dates, both ends included. Balances are added up by date, not copied from the lines: those follow the order of
 * posting, which is another one when a sandbox moved the date of its seed.
 */
export function statement(state: EngineState, accountNo: string, range: { from?: string; to?: string } = {}): Statement | null {
  if (!recordOf(state.accounts, accountNo)) return null
  const to = range.to ?? state.day.businessDate
  const from = range.from ?? `${to.slice(0, 7)}-01`
  const own = state.journals.flatMap((journal) => journal.lines.flatMap((line, position) => (line.accountNo === accountNo ? [{ journal, line, position, amount: parseMoney(line.amount) }] : [])))
  const effect = ({ line, amount }: (typeof own)[number]): Minor => signedForAccount(line.gl, line.drCr, amount)
  const opening = sum(own.filter(({ journal }) => journal.businessDate < from).map(effect))
  const totals = new TotalsCounter()
  let balance = opening
  const lines = own.filter(({ journal }) => journal.businessDate >= from && journal.businessDate <= to).map((entry): StatementLine => {
    const { journal, line, position, amount } = entry
    balance += effect(entry)
    totals.add(line.drCr, amount)
    return { ...journalLineRow(journal, line, position), balance_after: formatMoney(balance), narrative: journal.narrative, channel: journal.channel }
  })
  return { accountNo, from, to, opening: formatMoney(opening), closing: formatMoney(balance), totals: totals.value, lines }
}
