/** The normalised document of SPEC section 11, used to compare engines. */
import { accountsAscending, availableBalance, ledger } from './accounts'
import { glBalances } from './journal'
import { formatMoney } from './money'
import { createCoreState } from './state'
import { expectedCash, openTills } from './tills'
import type { CommandResult, EngineState, Journal, JournalLine } from './types'

export interface ScenarioStepOutcome {
  readonly id: string
  readonly results: readonly CommandResult[]
  /** True for a step with "repeat": counts are reported and its journals are ordered by content. */
  readonly repeated: boolean
  /** Number of journals in the state before and after the step. */
  readonly journalsBefore: number
  readonly journalsAfter: number
  /** Business date of the audit record that the step wrote last. */
  readonly auditDate: string | null
}

export interface ScenarioContext {
  readonly scenario: string
  readonly steps: readonly ScenarioStepOutcome[]
  readonly engine?: { readonly version?: string; readonly environment?: string; readonly capturedAt?: string }
}

export interface NormalisedStep {
  readonly id: string
  readonly status?: string
  readonly error?: string | null
  readonly field?: string | null
  readonly replayed?: boolean
  readonly businessDate?: string | null
  readonly auditDate?: string | null
  readonly journal?: string | null
  /** Names of the result fields in ascending order, null without a result. */
  readonly result?: readonly string[] | null
  readonly counts?: Readonly<Record<string, number>>
}

export interface NormalisedState {
  readonly scenario: string
  readonly engine: { readonly provenance: 'SIMULATION'; readonly name: string; readonly version?: string; readonly environment?: string; readonly capturedAt?: string }
  readonly steps: readonly NormalisedStep[]
  readonly journals: readonly { label: string; txnCode: string; businessDate: string; originBranch: string; narrative: string | null; reversalOf: string | null; lines: readonly Omit<JournalLine, 'balanceAfter'>[] }[]
  readonly accounts: readonly { accountNo: string; currency: string; ledger: string; available: string; status: string; restriction: string; accruedInterest: string; accruedPosted: string }[]
  readonly gl: Readonly<Record<string, string>>
  readonly termDeposits: readonly { accountNo: string; status: string; principal: string; rate: string; startDate: string; maturityDate: string; instruction: string }[]
  readonly loans: readonly { accountNo: string; status: string; payment: string; instalments: readonly string[] }[]
  /** Steps are written as name:status:itemCount:journalCount. */
  readonly batches: readonly { kind: string; businessDate: string; status: string; attempts: number; steps: readonly string[] }[]
  readonly openItems: Readonly<Record<'approvals' | 'exceptions' | 'suspense' | 'orders' | 'riskFlags' | 'holds' | 'tills', readonly string[]>>
  readonly day: { readonly businessDate: string; readonly state: string }
}

const ascending = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const lineKey = (line: Omit<JournalLine, 'balanceAfter'>): string => [line.branch, line.gl, line.accountNo ?? '', line.currency, line.drCr, line.amount.padStart(20, '0')].join('|')

function sortedLines(journal: Journal): Omit<JournalLine, 'balanceAfter'>[] {
  return journal.lines
    .map(({ branch, gl, accountNo, currency, drCr, amount }) => ({ branch, gl, accountNo, currency, drCr, amount }))
    .sort((a, b) => ascending(lineKey(a), lineKey(b)))
}

const contentKey = (journal: Journal): string => [journal.txnCode, journal.businessDate, journal.originBranch, journal.narrative ?? '', ...sortedLines(journal).map(lineKey)].join('\n')

/** Session journals in creation order, a repeated group ordered by content. */
function orderedJournals(state: EngineState, steps: readonly ScenarioStepOutcome[]): Journal[] {
  const ordered = [...state.journals]
  for (const step of steps.filter((item) => item.repeated)) {
    const group = ordered.slice(step.journalsBefore, step.journalsAfter).sort((a, b) => ascending(contentKey(a), contentKey(b)))
    ordered.splice(step.journalsBefore, group.length, ...group)
  }
  return ordered.filter((journal) => journal.no > state.seedJournalNo)
}

function normaliseStep(step: ScenarioStepOutcome, labels: ReadonlyMap<string, string>): NormalisedStep {
  if (step.repeated) {
    const counts: Record<string, number> = {}
    for (const result of step.results) {
      const key = result.error ? `${result.status}:${result.error.symbol}` : result.replayed ? `${result.status}:replayed` : result.status
      counts[key] = (counts[key] ?? 0) + 1
    }
    return { id: step.id, counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => ascending(a, b))) }
  }
  const result = step.results[0]
  if (!result) return { id: step.id }
  return {
    id: step.id,
    status: result.status,
    error: result.error?.symbol ?? null,
    field: result.error?.field ?? null,
    replayed: result.replayed,
    businessDate: result.businessDate,
    auditDate: step.auditDate,
    journal: result.reference === null ? null : (labels.get(result.reference) ?? result.reference),
    result: result.result && Object.keys(result.result).sort(ascending),
  }
}

function openItems(state: EngineState): NormalisedState['openItems'] {
  const open = <T extends { readonly status: string }>(items: Readonly<Record<string, T>>, status: string): T[] => Object.values(items).filter((item) => item.status === status)
  return {
    approvals: open(state.approvals, 'PENDING').map((item) => item.operation).sort(),
    exceptions: open(state.exceptions, 'OPEN').map((item) => item.type).sort(),
    suspense: open(state.suspense, 'OPEN').map((item) => `${item.amount}:${item.reason}`).sort(),
    orders: Object.values(state.orders).map((item) => `${item.rail}:${item.amount}:${item.status}`).sort(),
    riskFlags: open(state.riskFlags, 'OPEN').map((item) => `${item.rule}:${item.amount}`).sort(),
    holds: open(state.holds, 'ACTIVE').map((item) => `${item.accountNo}:${item.amount}`).sort(),
    tills: openTills(state).map((till) => `${till.userId}:${formatMoney(expectedCash(till))}`).sort(),
  }
}

const byAccount = <T extends { readonly accountNo: string }>(items: Readonly<Record<string, T>>): T[] => Object.values(items).sort((a, b) => ascending(a.accountNo, b.accountNo))

function depositRows(state: EngineState): NormalisedState['termDeposits'] {
  return byAccount(state.termDeposits).map(({ accountNo, status, principal, rate, startDate, maturityDate, instruction }) => ({
    accountNo, status, principal, rate, startDate, maturityDate, instruction,
  }))
}

function loanRows(state: EngineState): NormalisedState['loans'] {
  return byAccount(state.loans).map(({ accountNo, status, payment, instalments }) => ({
    accountNo, status, payment, instalments: instalments.map((item) => [item.number, item.status, item.dueDate, item.principal, item.interest].join(':')),
  }))
}

/** Batch runs in the order in which they first started. */
function batchRows(state: EngineState): NormalisedState['batches'] {
  return Object.values(state.batchRuns)
    .sort((a, b) => ascending(a.startedAt, b.startedAt) || ascending(a.runId, b.runId))
    .map(({ kind, businessDate, status, attemptCount, steps }) => ({
      kind, businessDate, status, attempts: attemptCount, steps: steps.map((step) => [step.name, step.status, step.itemCount, step.journalCount].join(':')),
    }))
}

/** Rows that are new or differ from the seed. */
function changed<T>(rows: readonly T[], seededRows: readonly T[]): T[] {
  const known = new Set(seededRows.map((row) => JSON.stringify(row)))
  return rows.filter((row) => !known.has(JSON.stringify(row)))
}

export function normalise(state: EngineState, context: ScenarioContext): NormalisedState {
  const seeded = createCoreState()
  const journals = orderedJournals(state, context.steps)
  const labels = new Map(journals.map((journal, position) => [journal.reference, `J${position + 1}`]))
  return {
    scenario: context.scenario,
    engine: { provenance: 'SIMULATION', name: 'nexus400-simulation', ...context.engine },
    steps: context.steps.map((step) => normaliseStep(step, labels)),
    journals: journals.map((journal) => ({
      label: labels.get(journal.reference) ?? '',
      txnCode: journal.txnCode,
      businessDate: journal.businessDate,
      originBranch: journal.originBranch,
      narrative: journal.narrative,
      reversalOf: journal.reversalOf === null ? null : (labels.get(journal.reversalOf) ?? journal.reversalOf),
      lines: sortedLines(journal),
    })),
    accounts: accountsAscending(state).map((account) => ({
      accountNo: account.accountNo,
      currency: account.currency,
      ledger: formatMoney(ledger(account)),
      available: formatMoney(availableBalance(state, account)),
      status: account.status,
      restriction: account.restriction,
      accruedInterest: account.accruedInterest,
      accruedPosted: account.accruedPosted,
    })),
    gl: Object.fromEntries([...glBalances(state)].filter(([, balance]) => balance !== 0n).sort(([a], [b]) => ascending(a, b)).map(([key, balance]) => [key, formatMoney(balance)])),
    termDeposits: changed(depositRows(state), depositRows(seeded)),
    loans: changed(loanRows(state), loanRows(seeded)),
    batches: batchRows(state),
    openItems: openItems(state),
    day: { businessDate: state.day.businessDate, state: state.day.state },
  }
}
