/** Builds the initial state from the shared core seed. */
import seed from '@contracts/fixtures/seed-core.json'
import { parameterDefaults } from './catalog'
import { previousBusinessDay } from './calendar'
import { type Minor, formatMoney, parseMoney } from './money'
import type { Account, Customer, DayState, Dictionary, EngineState, Instalment, Instruction, Journal, JournalLine, Till, VirtualAccount } from './types'

export interface SeedOverrides {
  /** Opens the sandbox on another business date. */
  readonly businessDate?: string
  /** Closes the seeded till with its expected cash, so an end of day can run at once. */
  readonly closeSeedTill?: boolean
}

const utc = (timestamp: string): string => new Date(timestamp).toISOString()
const referenceNumber = (reference: string): number => Number(reference.slice(2))

function index<T>(items: readonly T[], key: (item: T) => string): Dictionary<T> {
  return Object.fromEntries(items.map((item) => [key(item), item]))
}

/** Loans grow with debits, deposits with credits. */
export function signedForAccount(controlGl: string, drCr: string, amount: Minor): Minor {
  return (controlGl === '1200') === (drCr === 'D') ? amount : -amount
}

function seedJournals(): Journal[] {
  const balances = new Map<string, Minor>()
  return seed.journals.map((journal) => ({
    no: referenceNumber(journal.reference),
    reference: journal.reference,
    txnCode: journal.txnCode,
    businessDate: journal.businessDate,
    valueDate: journal.businessDate,
    originBranch: journal.originBranch,
    channel: journal.channel,
    maker: journal.maker,
    checker: journal.checker,
    narrative: journal.narrative,
    requestKey: null,
    reversalOf: null,
    approvalId: null,
    correlationId: null,
    tillId: journal.txnCode === 'TIL' ? 'TL1' : null,
    postedAt: utc(journal.postedAt),
    lines: journal.lines.map((line): JournalLine => {
      const drCr = line.drCr as JournalLine['drCr']
      if (line.accountNo === null) return { ...line, drCr, balanceAfter: null }
      const after = (balances.get(line.accountNo) ?? 0n) + signedForAccount(line.gl, drCr, parseMoney(line.amount))
      balances.set(line.accountNo, after)
      return { ...line, drCr, balanceAfter: formatMoney(after) }
    }),
  }))
}

function seedAccounts(): Account[] {
  return seed.accounts.map((account) => ({
    ...account,
    status: account.status as Account['status'],
    restriction: account.restriction as Account['restriction'],
    closedOn: null,
    reactivatedOn: null,
    accrualDate: null,
  }))
}

/** Highest used sequence per prefix: branch, branch and class, or 88 and branch for virtual accounts. */
function seedNumbering(): Dictionary<number> {
  const highest: Record<string, number> = {}
  const note = (key: string, value: number): void => {
    highest[key] = Math.max(highest[key] ?? 0, value)
  }
  for (const customer of seed.customers) note(customer.cifNo.slice(0, 3), Number(customer.cifNo.slice(3)))
  for (const account of seed.accounts) note(account.accountNo.slice(0, 6), Number(account.accountNo.slice(6)))
  for (const item of seed.virtualAccounts) note(item.vaNo.slice(0, 5), Number(item.vaNo.slice(5)))
  return highest
}

function seedTills(journals: readonly Journal[]): Till[] {
  return seed.tills.map((till, position) => ({
    tillId: `TL${position + 1}`,
    userId: till.userId,
    branch: till.branch,
    businessDate: till.businessDate,
    currency: till.currency,
    opening: till.opening,
    cashIn: till.cashIn,
    cashOut: till.cashOut,
    counted: null,
    difference: null,
    status: till.status as Till['status'],
    openedAt: journals.find((journal) => journal.txnCode === 'TIL' && journal.maker === till.userId)?.postedAt ?? utc(`${till.businessDate}T08:00:00+07:00`),
    closedAt: null,
    closedBy: null,
  }))
}

function closingJournal(till: Till, no: number): Journal {
  const line = (gl: string, drCr: JournalLine['drCr']): JournalLine => ({
    branch: till.branch, gl, accountNo: null, currency: till.currency, drCr, amount: till.opening, balanceAfter: null,
  })
  return {
    no,
    reference: `NX${no}`,
    txnCode: 'TIC',
    businessDate: till.businessDate,
    valueDate: till.businessDate,
    originBranch: till.branch,
    channel: 'TELLER',
    maker: till.userId,
    checker: null,
    narrative: 'Till close',
    requestKey: null,
    reversalOf: null,
    approvalId: null,
    correlationId: null,
    tillId: till.tillId,
    postedAt: till.openedAt,
    lines: [line('1010', 'D'), line('1020', 'C')],
  }
}

export function createCoreState(overrides: SeedOverrides = {}): EngineState {
  const journals = seedJournals()
  let tills = seedTills(journals)
  let lastNo = seed.nextReferenceNumber - 1
  if (overrides.closeSeedTill) {
    for (const till of tills) journals.push(closingJournal(till, (lastNo += 1)))
    tills = tills.map((till) => ({ ...till, counted: till.opening, difference: '0.00', status: 'CLOSED', closedAt: till.openedAt, closedBy: till.userId }))
  }
  const businessDate = overrides.businessDate ?? seed.businessDate
  return {
    day: {
      businessDate,
      state: seed.dayState as DayState,
      previousDate: overrides.businessDate ? previousBusinessDay(businessDate) : seed.previousBusinessDate,
    },
    sequences: { journal: lastNo, approval: 0, order: 0, suspense: 0, exception: 0, hold: 0, riskFlag: 0, batchRun: 0, recon: 0, till: tills.length, audit: 0 },
    numbering: seedNumbering(),
    seedJournalNo: lastNo,
    parameters: index(parameterDefaults.map((item) => ({ ...item, min: item.min ?? null, max: item.max ?? null, updatedBy: null, updatedAt: null })), (item) => item.key),
    users: index(seed.users.map((user) => ({ ...user, status: 'ACTIVE' as const })), (user) => user.userId),
    customers: index<Customer>(seed.customers.map((customer) => ({ ...customer })), (customer) => customer.cifNo),
    accounts: index(seedAccounts(), (account) => account.accountNo),
    holds: {},
    tills: index(tills, (till) => till.tillId),
    termDeposits: index(
      seed.termDeposits.map((item) => ({ ...item, instruction: item.instruction as Instruction, status: 'ACTIVE' as const, rolloverCount: 0 })),
      (item) => item.accountNo,
    ),
    loans: index(
      seed.loans.map((loan) => ({
        ...loan,
        status: 'ACTIVE' as const,
        instalments: loan.instalments.map((item): Instalment => ({
          ...item, status: item.status as Instalment['status'], penalty: null, recognisedOn: null, paidOn: null, paidReference: null,
        })),
      })),
      (loan) => loan.accountNo,
    ),
    virtualAccounts: index(seed.virtualAccounts.map((item) => ({ ...item, status: item.status as VirtualAccount['status'] })), (item) => item.vaNo),
    billers: index(seed.billers.map((item) => ({ ...item })), (item) => item.billerCode),
    merchants: index(seed.merchants.map((item) => ({ ...item })), (item) => item.merchantId),
    fxRates: seed.fxRates.map((rate) => ({ ...rate })),
    journals,
    reversals: {},
    approvals: {},
    orders: {},
    suspense: {},
    exceptions: {},
    riskFlags: {},
    limitUsage: {},
    requests: {},
    batchRuns: {},
    reconRuns: {},
    glSnapshots: {},
    audit: [],
    seals: [],
  }
}
