/** Risk rules of SPEC section 10. Flags are created with the posting and never block it. */
import { isTransactional } from './accounts'
import { BASE_CURRENCY, txnCodes } from './catalog'
import type { CommandContext } from './context'
import { type Minor, formatMoney, parseMoney } from './money'
import type { EngineState, Journal } from './types'

export function parameterMoney(state: EngineState, key: string): Minor {
  return parseMoney(state.parameters[key]?.value ?? '0.00')
}

export function parameterInteger(state: EngineState, key: string): number {
  return Number(state.parameters[key]?.value ?? '0')
}

function raise(context: CommandContext, rule: string, journal: Journal, about: { accountNo: string | null; cifNo: string | null; amount: Minor; detail: string }): void {
  const { state, work } = context
  const number = state.sequences.riskFlag + 1
  work.patch(state.sequences, { riskFlag: number })
  work.put(state.riskFlags, `RF${number}`, {
    flagId: `RF${number}`,
    rule,
    reference: journal.reference,
    accountNo: about.accountNo,
    cifNo: about.cifNo,
    amount: formatMoney(about.amount),
    businessDate: journal.businessDate,
    status: 'OPEN',
    detail: about.detail,
    createdAt: journal.postedAt,
    disposedBy: null,
    disposedAt: null,
    note: null,
  })
}

/** Journals of the current business date, newest first. */
function* today(state: EngineState): Generator<Journal> {
  for (let index = state.journals.length - 1; index >= 0; index -= 1) {
    const journal = state.journals[index] as Journal
    if (journal.businessDate !== state.day.businessDate) return
    yield journal
  }
}

/** Debits of the journal per transactional account. */
function accountDebits(state: EngineState, journal: Journal): Map<string, Minor> {
  const debits = new Map<string, Minor>()
  for (const line of journal.lines) {
    if (line.accountNo === null || line.drCr !== 'D') continue
    const account = state.accounts[line.accountNo]
    if (account && isTransactional(account)) debits.set(line.accountNo, (debits.get(line.accountNo) ?? 0n) + parseMoney(line.amount))
  }
  return debits
}

function cashAmount(journal: Journal): { accountNo: string; amount: Minor } | null {
  const line = journal.lines.find((item) => item.accountNo !== null)
  return line?.accountNo ? { accountNo: line.accountNo, amount: parseMoney(line.amount) } : null
}

function cashRules(context: CommandContext, journal: Journal): void {
  const { state } = context
  const cash = cashAmount(journal)
  if (!cash) return
  const threshold = parameterMoney(state, 'risk.largeCash.idr')
  const cifNo = state.accounts[cash.accountNo]?.cifNo ?? null
  if (cash.amount >= threshold) {
    raise(context, 'R01_LARGE_CASH', journal, { ...cash, cifNo, detail: 'Cash amount reached the large cash threshold' })
  }
  let total = 0n
  for (const other of today(state)) {
    if (other.txnCode !== journal.txnCode) continue
    const amount = cashAmount(other)
    if (!amount || state.accounts[amount.accountNo]?.cifNo !== cifNo) continue
    if (amount.amount >= threshold) return
    total += amount.amount
  }
  if (total >= threshold) {
    raise(context, 'R02_STRUCTURING', journal, { accountNo: cash.accountNo, cifNo, amount: total, detail: 'Several smaller cash amounts together reached the threshold' })
  }
}

function debitJournalCount(state: EngineState, accountNo: string): number {
  let count = 0
  for (const journal of today(state)) {
    if (!txnCodes.get(journal.txnCode)?.customerInitiated) continue
    if (journal.lines.some((line) => line.accountNo === accountNo && line.drCr === 'D')) count += 1
  }
  return count
}

function debitRules(context: CommandContext, journal: Journal): void {
  const { state } = context
  for (const [accountNo, amount] of accountDebits(state, journal)) {
    const account = state.accounts[accountNo]
    if (!account) continue
    const about = { accountNo, cifNo: account.cifNo, amount }
    if (debitJournalCount(state, accountNo) >= parameterInteger(state, 'risk.velocity.count')) {
      raise(context, 'R03_VELOCITY', journal, { ...about, detail: 'Customer debits on this account reached the daily count' })
    }
    if (account.currency !== BASE_CURRENCY) continue
    if (account.reactivatedOn === state.day.businessDate && amount >= parameterMoney(state, 'risk.reactivated.idr')) {
      raise(context, 'R04_REACTIVATED', journal, { ...about, detail: 'Large debit on the day the account was reactivated' })
    }
    if (state.customers[account.cifNo]?.riskRating === 'HIGH' && amount >= parameterMoney(state, 'risk.highRiskCif.idr')) {
      raise(context, 'R05_HIGH_RISK_CIF', journal, { ...about, detail: 'Large debit by a customer rated high risk' })
    }
  }
}

/** Called after the journal is appended, so counts and totals include it. */
export function raiseRiskFlags(context: CommandContext, journal: Journal): void {
  if (journal.txnCode === 'DEP' || journal.txnCode === 'WDL') cashRules(context, journal)
  debitRules(context, journal)
}
