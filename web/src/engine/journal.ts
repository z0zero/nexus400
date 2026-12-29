/** Journal lines, inter-branch completion, balance refusal and posting to account balances. */
import { accountByNo, controlGl } from './accounts'
import { BASE_CURRENCY, HEAD_OFFICE, INTER_BRANCH_GL, branches, glAccounts, postingScale, txnCodes } from './catalog'
import type { CommandContext } from './context'
import { reject } from './errors'
import { type Minor, absolute, fitsPostingScale, formatMoney, parseMoney } from './money'
import { raiseRiskFlags } from './risk'
import { signedForAccount } from './state'
import type { Account, DrCr, EngineState, Journal, JournalLine } from './types'

export interface DraftLine {
  readonly branch: string
  readonly gl: string
  readonly accountNo: string | null
  readonly currency: string
  readonly drCr: DrCr
  readonly amount: Minor
}

export interface JournalDraft {
  readonly txnCode: string
  readonly originBranch: string
  readonly lines: readonly DraftLine[]
  /** One text of the request. Journals that no request words have none. */
  readonly narrative?: string | null
  readonly reversalOf?: string
  readonly tillId?: string
}

/** A line on a customer account, always at the account's branch and control GL. */
export function onAccount(account: Account, drCr: DrCr, amount: Minor): DraftLine {
  return { branch: account.branch, gl: controlGl(account), accountNo: account.accountNo, currency: account.currency, drCr, amount }
}

/** A line on a GL. Centralised GL codes always post at head office. */
export function onGl(branch: string, gl: string, currency: string, drCr: DrCr, amount: Minor): DraftLine {
  return { branch: glAccounts.get(gl)?.centralised ? HEAD_OFFICE : branch, gl, accountNo: null, currency, drCr, amount }
}

export const signed = (line: { drCr: DrCr }, amount: Minor): Minor => (line.drCr === 'D' ? amount : -amount)

function netBy(lines: readonly DraftLine[], key: (line: DraftLine) => string): Map<string, Minor> {
  const net = new Map<string, Minor>()
  for (const line of lines) net.set(key(line), (net.get(key(line)) ?? 0n) + signed(line, line.amount))
  return net
}

/** Appends GL 1900 lines for every branch and currency whose business lines do not net to zero. */
export function withInterBranchLines(lines: readonly DraftLine[]): DraftLine[] {
  const net = netBy(lines, (line) => `${line.branch}/${line.currency}`)
  const extra: DraftLine[] = []
  for (const key of [...net.keys()].sort()) {
    const difference = net.get(key) ?? 0n
    if (difference === 0n) continue
    const [branch = '', currency = ''] = key.split('/')
    extra.push({ branch, gl: INTER_BRANCH_GL, accountNo: null, currency, drCr: difference > 0n ? 'C' : 'D', amount: absolute(difference) })
  }
  return [...lines, ...extra]
}

const isUnbalanced = (lines: readonly DraftLine[], key: (line: DraftLine) => string): boolean => [...netBy(lines, key).values()].some((net) => net !== 0n)

/** Checked before inter-branch lines are added, because those would hide a one-sided journal. */
export function assertBusinessBalance(lines: readonly DraftLine[]): void {
  if (isUnbalanced(lines, (line) => line.currency)) reject('UNBALANCED_JOURNAL')
}

/** Refuses completed lines that are malformed or do not balance per branch and currency. */
export function assertPostable(state: EngineState, lines: readonly DraftLine[]): void {
  for (const line of lines) {
    const gl = glAccounts.get(line.gl)
    const account = line.accountNo === null ? null : state.accounts[line.accountNo]
    const matches = line.accountNo === null ? gl?.control !== true
      : account !== undefined && account !== null && controlGl(account) === line.gl && account.branch === line.branch && account.currency === line.currency
    const placed = gl !== undefined && branches.has(line.branch) && (!gl.centralised || line.branch === HEAD_OFFICE)
    if (!matches || !placed || line.amount <= 0n || !fitsPostingScale(line.amount, postingScale(line.currency))) {
      throw new RangeError(`Malformed journal line ${line.branch}/${line.gl}/${line.accountNo ?? '-'} ${formatMoney(line.amount)}`)
    }
  }
  if (lines.length < 2 || isUnbalanced(lines, (line) => `${line.branch}/${line.currency}`)) reject('UNBALANCED_JOURNAL')
}

function applyLine(context: CommandContext, line: DraftLine, customerInitiated: boolean): JournalLine {
  const posted = { branch: line.branch, gl: line.gl, accountNo: line.accountNo, currency: line.currency, drCr: line.drCr, amount: formatMoney(line.amount) }
  if (line.accountNo === null) return { ...posted, balanceAfter: null }
  const account = accountByNo(context.state, line.accountNo)
  const after = parseMoney(account.ledgerBalance) + signedForAccount(line.gl, line.drCr, line.amount)
  if (after < 0n) throw new RangeError(`Account ${account.accountNo} would fall below zero`)
  context.work.patch(account, {
    ledgerBalance: formatMoney(after),
    ...(customerInitiated ? { lastCustomerTxnOn: context.state.day.businessDate } : {}),
  })
  return { ...posted, balanceAfter: formatMoney(after) }
}

/** Posts the draft in the current unit of work. Returns null when every line amount is zero. */
export function postJournal(context: CommandContext, draft: JournalDraft): Journal | null {
  const business = draft.lines.filter((line) => line.amount !== 0n)
  if (business.length === 0) return null
  assertBusinessBalance(business)
  const lines = withInterBranchLines(business)
  assertPostable(context.state, lines)

  const { state, work } = context
  const code = txnCodes.get(draft.txnCode)
  if (!code) throw new RangeError(`Unknown transaction code ${draft.txnCode}`)
  const no = state.sequences.journal + 1
  work.patch(state.sequences, { journal: no })
  let debitApplied = false
  const posted = lines.map((line) => {
    const result = applyLine(context, line, code.customerInitiated)
    if (!debitApplied && line.drCr === 'D') {
      debitApplied = true
      context.fault('AFTER_DEBIT')
    }
    return result
  })
  const journal: Journal = {
    no,
    reference: `NX${no}`,
    txnCode: draft.txnCode,
    businessDate: state.day.businessDate,
    valueDate: state.day.businessDate,
    originBranch: draft.originBranch,
    channel: context.channel,
    maker: context.user.userId,
    checker: context.checker,
    narrative: draft.narrative ?? null,
    requestKey: context.requestKey,
    reversalOf: draft.reversalOf ?? null,
    approvalId: context.approvalId,
    correlationId: context.correlationId,
    tillId: draft.tillId ?? null,
    postedAt: context.now(),
    lines: Object.freeze(posted.map((line) => Object.freeze(line))),
  }
  work.append(state.journals, Object.freeze(journal))
  if (draft.reversalOf !== undefined) work.put(state.reversals, draft.reversalOf, journal.reference)
  if (code.customerInitiated) raiseRiskFlags(context, journal)
  return journal
}

/** Journals are ordered by number, so a reference is found by binary search. */
export function findJournal(state: EngineState, reference: string): Journal | undefined {
  if (!/^NX[1-9][0-9]*$/.test(reference)) return undefined
  const wanted = Number(reference.slice(2))
  let low = 0
  let high = state.journals.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const journal = state.journals[middle] as Journal
    if (journal.no === wanted) return journal
    if (journal.no < wanted) low = middle + 1
    else high = middle - 1
  }
  return undefined
}

/** Total debits in the currency of the first line, inter-branch lines left out. */
export function journalAmount(journal: Journal): { amount: Minor; currency: string } {
  const currency = journal.lines[0]?.currency ?? BASE_CURRENCY
  let amount = 0n
  for (const line of journal.lines) {
    if (line.drCr === 'D' && line.gl !== INTER_BRANCH_GL && line.currency === currency) amount += parseMoney(line.amount)
  }
  return { amount, currency }
}

/** Balance per branch/gl/currency as debit minus credit, computed from every posted line. */
export function glBalances(state: EngineState): Map<string, Minor> {
  const balances = new Map<string, Minor>()
  for (const journal of state.journals) {
    for (const line of journal.lines) {
      const key = `${line.branch}/${line.gl}/${line.currency}`
      balances.set(key, (balances.get(key) ?? 0n) + signed(line, parseMoney(line.amount)))
    }
  }
  return balances
}
