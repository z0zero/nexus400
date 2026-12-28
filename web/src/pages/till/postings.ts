import type { Account } from '@/data/contract'
import { compare, subtract, type Decimal } from '@/lib/money'
import { completeJournal, onAccount, onGl, type PostingLine } from '@/ui/posting/lines'

const VAULT = '1010'
const TILL = '1020'
const SHORTAGE = '5030'
const OVERAGE = '4040'
const NOTHING: Decimal = '0.00'

/** TIL: the float leaves the vault and becomes teller cash. */
export const openingLines = (branch: string, amount: Decimal): readonly PostingLine[] => completeJournal([onGl(branch, TILL, 'D', amount), onGl(branch, VAULT, 'C', amount)])

/** TIC: the counted cash goes back to the vault, the expected cash leaves the till, and the rest is a shortage or an overage. */
export function closingLines(branch: string, counted: Decimal, expected: Decimal): readonly PostingLine[] {
  const missing = compare(counted, expected) < 0
  return completeJournal([
    onGl(branch, VAULT, 'D', counted),
    onGl(branch, SHORTAGE, 'D', missing ? subtract(expected, counted) : NOTHING),
    onGl(branch, TILL, 'C', expected),
    onGl(branch, OVERAGE, 'C', missing ? NOTHING : subtract(counted, expected)),
  ])
}

/** DEP: cash into the till, credit to the customer. */
export const depositLines = (tillBranch: string, account: Account, amount: Decimal): readonly PostingLine[] => completeJournal([onGl(tillBranch, TILL, 'D', amount), onAccount(account, 'C', amount)])

/** WDL: debit to the customer, cash out of the till. */
export const withdrawalLines = (tillBranch: string, account: Account, amount: Decimal): readonly PostingLine[] => completeJournal([onAccount(account, 'D', amount), onGl(tillBranch, TILL, 'C', amount)])
