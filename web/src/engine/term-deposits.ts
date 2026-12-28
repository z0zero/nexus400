/** Term deposit postings shared by the early break and the start-of-day maturity step. */
import { accountByNo, ledger } from './accounts'
import { product } from './catalog'
import { addMonths, daysBetween } from './calendar'
import type { CommandContext } from './context'
import { onAccount, onGl, postJournal } from './journal'
import { type Minor, parseMoney, parseRate } from './money'
import { type AccrualUpdate, accrualOf, accrueTo, interestTax } from './rules/interest'
import type { Account, EngineState, Journal, TermDeposit } from './types'

const NO_ACCRUAL = { accruedInterest: '0.000000', accruedPosted: '0.00' } as const

/** Accrual from the start of the current cycle to the next business date, never past maturity. */
export function depositAccrual(account: Account, deposit: TermDeposit, nextBusinessDate: string): AccrualUpdate {
  const end = nextBusinessDate < deposit.maturityDate ? nextBusinessDate : deposit.maturityDate
  const elapsed = Math.max(daysBetween(deposit.startDate, end), 0)
  return accrueTo(account, accrualOf(parseMoney(deposit.principal), parseRate(deposit.rate), elapsed))
}

/** Early break: accrued interest is forfeited and the principal returns to the linked account. */
export function breakDeposit(context: CommandContext, deposit: TermDeposit, originBranch: string): Journal | null {
  const { state, work } = context
  const account = accountByNo(state, deposit.accountNo)
  const linked = accountByNo(state, deposit.linkedAccountNo)
  const accrued = parseMoney(account.accruedPosted)
  const principal = ledger(account)
  const journal = postJournal(context, {
    txnCode: 'TDB', originBranch,
    lines: [
      onGl(account.branch, '2100', account.currency, 'D', accrued),
      onGl(account.branch, '5020', account.currency, 'C', accrued),
      onAccount(account, 'D', principal),
      onAccount(linked, 'C', principal),
    ],
  })
  work.patch(deposit, { status: 'BROKEN' })
  work.patch(account, { ...NO_ACCRUAL, status: 'CLOSED', closedOn: state.day.businessDate })
  return journal
}

function rollOver(state: EngineState, deposit: TermDeposit, account: Account): Partial<TermDeposit> {
  const terms = product(account.productCode)
  const termMonths = terms.termMonths ?? deposit.termMonths
  return {
    principal: accountByNo(state, account.accountNo).ledgerBalance,
    rate: terms.rate ?? deposit.rate,
    termMonths,
    startDate: deposit.maturityDate,
    maturityDate: addMonths(deposit.maturityDate, termMonths),
    rolloverCount: deposit.rolloverCount + 1,
  }
}

/** Pays the contractual interest and either returns the principal or starts the next cycle. */
export function matureDeposit(context: CommandContext, deposit: TermDeposit): Journal | null {
  const { state, work } = context
  const account = accountByNo(state, deposit.accountNo)
  const linked = accountByNo(state, deposit.linkedAccountNo)
  const { branch, currency } = account
  const principal = ledger(account)
  const gross = parseMoney(account.accruedPosted)
  const tax = interestTax(state, gross, currency, principal)
  const destination = deposit.instruction === 'ROLLOVER_ALL' ? account : linked
  const paysOut = deposit.instruction === 'PAYOUT'
  const journal = postJournal(context, {
    txnCode: 'TDM', originBranch: '000', narrative: `Term deposit maturity ${deposit.maturityDate}`,
    lines: [
      onGl(branch, '2100', currency, 'D', gross),
      onAccount(destination, 'C', gross),
      onAccount(destination, 'D', tax),
      onGl(branch, '2200', currency, 'C', tax),
      ...(paysOut ? [onAccount(account, 'D', principal), onAccount(linked, 'C', principal)] : []),
    ],
  })
  if (paysOut) {
    work.patch(deposit, { status: 'MATURED' })
    work.patch(account, { ...NO_ACCRUAL, status: 'CLOSED', closedOn: state.day.businessDate })
  } else {
    work.patch(deposit, rollOver(state, deposit, account))
    work.patch(account, NO_ACCRUAL)
  }
  return journal
}

/** Interest at maturity before and after tax, for display. */
export function maturityProjection(state: EngineState, deposit: TermDeposit): { gross: Minor; tax: Minor; net: Minor } {
  const account = accountByNo(state, deposit.accountNo)
  const days = daysBetween(deposit.startDate, deposit.maturityDate)
  const principal = parseMoney(deposit.principal)
  const { accruedPosted } = accrueTo(account, accrualOf(principal, parseRate(deposit.rate), days))
  const gross = parseMoney(accruedPosted)
  const tax = interestTax(state, gross, account.currency, principal)
  return { gross, tax, net: gross - tax }
}
