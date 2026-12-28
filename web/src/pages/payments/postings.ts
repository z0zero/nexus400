import { RAILS } from '@/data/catalog'
import type { Account } from '@/data/contract'
import { add, type Decimal } from '@/lib/money'
import { completeJournal, HEAD_OFFICE, onAccount, onGl, type PostingLine } from '@/ui/posting/lines'

const BILLER_PAYABLE = '2400'
const SUSPENSE = '2300'
const CLEARING = '2310'
const FEES = '4010'
const settlementGl = (rail: string): string => RAILS.find((candidate) => candidate.rail === rail)?.settlementGl ?? ''

/** The fee leaves the same account and is income of its branch. */
const feeLines = (account: Account, fee: Decimal): readonly PostingLine[] => [onAccount(account, 'D', fee), onGl(account.branch, FEES, 'C', fee)]

/** EXO: the money leaves the customer and waits in clearing until the other bank answers. */
export const outgoingLines = (from: Account, amount: Decimal, fee: Decimal): readonly PostingLine[] => completeJournal([onAccount(from, 'D', amount), onGl(HEAD_OFFICE, CLEARING, 'C', amount), ...feeLines(from, fee)])

/** EXS: the other bank took the money, so clearing is emptied against the settlement account of the rail. */
export const settlementLines = (rail: string, amount: Decimal): readonly PostingLine[] => completeJournal([onGl(HEAD_OFFICE, CLEARING, 'D', amount), onGl(HEAD_OFFICE, settlementGl(rail), 'C', amount)])

/** REV of an EXO: every line comes back with the sides exchanged, the fee included. */
export const returnedLines = (from: Account, amount: Decimal, fee: Decimal): readonly PostingLine[] => outgoingLines(from, amount, fee).map((line) => ({ ...line, drCr: line.drCr === 'D' ? 'C' : 'D' }))

/** VAP: straight to the account behind the virtual number, without a fee. */
export const virtualAccountLines = (from: Account, to: Account, amount: Decimal): readonly PostingLine[] => completeJournal([onAccount(from, 'D', amount), onAccount(to, 'C', amount)])

/** BIL: head office owes the amount to the biller. */
export const billLines = (from: Account, amount: Decimal, fee: Decimal): readonly PostingLine[] => completeJournal([onAccount(from, 'D', amount), onGl(HEAD_OFFICE, BILLER_PAYABLE, 'C', amount), ...feeLines(from, fee)])

/** QRP: settled over the QRIS account, free for the customer. */
export const qrisLines = (from: Account, amount: Decimal): readonly PostingLine[] => completeJournal([onAccount(from, 'D', amount), onGl(HEAD_OFFICE, settlementGl('QRIS'), 'C', amount)])

/** PAY: one debit for all, one credit per employee, one fee for all lines. */
export const payrollLines = (from: Account, credits: readonly { to: Account; amount: Decimal }[], fee: Decimal): readonly PostingLine[] =>
  completeJournal([onAccount(from, 'D', add('0.00', ...credits.map(({ amount }) => amount))), ...credits.map(({ to, amount }) => onAccount(to, 'C', amount)), ...feeLines(from, fee)])

/** EXI or SUS: money that came in over a rail goes to its account, or to suspense when that account cannot take it. */
export const incomingLines = (rail: string, to: Account | undefined, amount: Decimal): readonly PostingLine[] => completeJournal([onGl(HEAD_OFFICE, settlementGl(rail), 'D', amount), to ? onAccount(to, 'C', amount) : onGl(HEAD_OFFICE, SUSPENSE, 'C', amount)])

/** SUR: out of suspense, to the right account or back over the rail. */
export const suspenseLines = (rail: string, to: Account | undefined, amount: Decimal): readonly PostingLine[] => completeJournal([onGl(HEAD_OFFICE, SUSPENSE, 'D', amount), to ? onAccount(to, 'C', amount) : onGl(HEAD_OFFICE, settlementGl(rail), 'C', amount)])

/** ATM: the machine pays out of its own cash at head office. */
export const atmLines = (from: Account, amount: Decimal, fee: Decimal): readonly PostingLine[] => completeJournal([onAccount(from, 'D', amount), onGl(HEAD_OFFICE, '1030', 'C', amount), ...feeLines(from, fee)])
