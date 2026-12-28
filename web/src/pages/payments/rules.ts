import { channelLimitOf, feeOf, RAILS, railOf, type RailCode } from '@/data/catalog'
import type { BankClient } from '@/data/client'
import type { Account, PayloadOf, Schemas } from '@/data/contract'
import { readFresh } from '@/data/query'
import type { TextRef } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { payments as words } from '@/i18n/payments.id'
import { digitsOnly } from '@/lib/format'
import { compare, formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { tidyAmount } from '@/ui/MoneyInput'
import { accountProblem, amountOf, amountProblem, fundsProblem, messageOf, problemsOf, type Finding, type Problem } from '@/ui/posting/checks'
import type { PostingLine } from '@/ui/posting/lines'
import { atmLines, billLines, incomingLines, outgoingLines, qrisLines, virtualAccountLines } from './postings'

export type VirtualAccount = Schemas['VirtualAccount']
export type PaymentOrder = Schemas['PaymentOrder']
export type SuspenseItem = Schemas['SuspenseItem']
/** Rails that reach another bank. QRIS reaches a merchant and is a payment of its own. */
export type BankRail = Exclude<RailCode, 'QRIS'>
export const BANK_RAILS = RAILS.filter((rail): rail is (typeof RAILS)[number] & { rail: BankRail } => rail.rail !== 'QRIS')

/** One payment at a time, by staff or by a synthetic adapter. Payroll has a page of its own. */
export type PaymentOperation = 'EXTERNAL_TRANSFER' | 'VA_PAYMENT' | 'BILL_PAYMENT' | 'QRIS_PAYMENT' | 'TRANSFER_INTERNAL' | 'ATM_WITHDRAWAL' | 'INCOMING_CREDIT'

/** Every field any payment has, as typed. A form shows the ones of its operation. */
export interface PaymentDraft {
  from: string
  to: string
  amount: string
  virtual: string
  biller: string
  reference: string
  merchant: string
  /** Empty means: the rail that suits the amount. */
  rail: string
  bank: string
  name: string
  narrative: string
  terminal: string
}
export type PaymentField = keyof PaymentDraft

export const EMPTY_PAYMENT: PaymentDraft = { from: '', to: '', amount: '', virtual: '', biller: '', reference: '', merchant: '', rail: '', bank: '', name: '', narrative: '', terminal: '' }

export const FIELDS: Readonly<Record<PaymentOperation, readonly PaymentField[]>> = {
  EXTERNAL_TRANSFER: ['from', 'bank', 'to', 'name', 'amount', 'rail'],
  VA_PAYMENT: ['virtual', 'from', 'amount'],
  BILL_PAYMENT: ['biller', 'reference', 'from', 'amount'],
  QRIS_PAYMENT: ['merchant', 'from', 'amount'],
  TRANSFER_INTERNAL: ['from', 'to', 'amount', 'narrative'],
  ATM_WITHDRAWAL: ['terminal', 'from', 'amount'],
  INCOMING_CREDIT: ['rail', 'bank', 'name', 'to', 'amount'],
}

const fits = ({ minAmount, maxAmount }: (typeof RAILS)[number], amount: Decimal): boolean => compare(amount, minAmount) >= 0 && compare(amount, maxAmount) <= 0
export const railFits = (code: string, amount: Decimal): boolean => {
  const rail = railOf(code)
  return rail !== undefined && fits(rail, amount)
}

/** The cheapest rail that takes the amount. */
export const suggestedRail = (amount: Decimal | undefined): BankRail | undefined => (amount === undefined ? undefined : [...BANK_RAILS].filter((rail) => fits(rail, amount)).sort((left, right) => compare(left.fee, right.fee))[0]?.rail)

export const chosenRail = ({ rail, amount }: Pick<PaymentDraft, 'rail' | 'amount'>): string => rail || (suggestedRail(amountOf(amount)) ?? '')

/** What the payer pays on top of the amount. */
export function feeFor(operation: PaymentOperation, draft: PaymentDraft): Decimal {
  if (operation === 'EXTERNAL_TRANSFER') return railOf(chosenRail(draft))?.fee ?? '0.00'
  if (operation === 'QRIS_PAYMENT') return railOf('QRIS')?.fee ?? '0.00'
  return operation === 'VA_PAYMENT' || operation === 'INCOMING_CREDIT' ? '0.00' : feeOf(operation, 'IDR')
}

/** Accounts and other records the entries name. */
export interface Parties {
  from?: Account
  /** Own-bank account to credit: typed for a transfer or an incoming credit, behind the number for a virtual account. */
  to?: Account
  virtual?: VirtualAccount
}

/** Whether an account can take money that came in over a rail. If not, the money goes to suspense. */
export const canReceive = (to: Account | undefined): boolean => to !== undefined && accountProblem(to.accountNo, to, 'CREDIT') === undefined

/** The entries as they will be posted, or none while something is missing. */
export function linesFor(operation: PaymentOperation, draft: PaymentDraft, { from, to }: Parties): readonly PostingLine[] {
  const amount = amountOf(draft.amount)
  if (!amount) return []
  if (operation === 'INCOMING_CREDIT') return draft.rail && draft.to.trim() ? incomingLines(draft.rail, canReceive(to) ? to : undefined, amount) : []
  if (from?.currency !== 'IDR') return []
  const fee = feeFor(operation, draft)
  switch (operation) {
    case 'EXTERNAL_TRANSFER':
      return outgoingLines(from, amount, fee)
    case 'BILL_PAYMENT':
      return billLines(from, amount, fee)
    case 'QRIS_PAYMENT':
      return qrisLines(from, amount)
    case 'ATM_WITHDRAWAL':
      return atmLines(from, amount, fee)
    default:
      return to ? virtualAccountLines(from, to, amount) : []
  }
}

/** The request body. Blank text is left out, as the contract treats it as missing. */
export const payloadFor = <O extends PaymentOperation>(operation: O, draft: PaymentDraft): PayloadOf<O> => bodyOf(operation, draft) as PayloadOf<O>

function bodyOf(operation: PaymentOperation, draft: PaymentDraft): PayloadOf<PaymentOperation> {
  const amount = amountOf(draft.amount) ?? '0.00'
  const fromAccountNo = digitsOnly(draft.from)
  const [toAccountNo, name, bank] = [draft.to, draft.name, draft.bank].map((text) => text.trim()) as [string, string, string]
  switch (operation) {
    case 'EXTERNAL_TRANSFER':
      return { rail: chosenRail(draft) as BankRail, fromAccountNo, toBank: bank, toAccountNo: toAccountNo.replace(/[\s-]/g, ''), beneficiaryName: name, amount }
    case 'VA_PAYMENT':
      return { vaNo: digitsOnly(draft.virtual), fromAccountNo, amount }
    case 'BILL_PAYMENT':
      return { billerCode: draft.biller, billReference: draft.reference.trim(), fromAccountNo, amount }
    case 'QRIS_PAYMENT':
      return { merchantId: draft.merchant, fromAccountNo, amount }
    case 'TRANSFER_INTERNAL':
      return { fromAccountNo, toAccountNo: digitsOnly(draft.to), amount, ...(draft.narrative.trim() ? { narrative: draft.narrative.trim() } : {}) }
    case 'ATM_WITHDRAWAL':
      return { accountNo: fromAccountNo, amount, terminalId: draft.terminal.trim() }
    case 'INCOMING_CREDIT':
      return { rail: draft.rail as BankRail, toAccountNo: toAccountNo.replace(/[\s-]/g, ''), amount, senderBank: bank, senderName: name }
  }
}

export const tidyPayment = (draft: PaymentDraft): PaymentDraft => ({ ...draft, amount: tidyAmount(draft.amount, 'IDR') })

const required = (text: string, key: Parameters<typeof words.ref>[0]): TextRef | undefined => (text.trim() ? undefined : words.ref(key))
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

function rangeProblem(code: string, amount: Decimal | undefined): TextRef | undefined {
  const rail = railOf(code)
  return rail && amount && !fits(rail, amount) ? messageOf(words, 'error.range', { rail: rail.name, min: rp(rail.minAmount), max: rp(rail.maxAmount) }) : undefined
}

/** Whatever can be told at a field before anything is sent, in the order of the form. The engine repeats it all and has the last word. */
export function checkPayment(operation: PaymentOperation, draft: PaymentDraft, parties: Parties): readonly Problem[] {
  const order: readonly string[] = FIELDS[operation]
  return [...problemsWith(operation, draft, parties)].sort((left, right) => order.indexOf(left.field) - order.indexOf(right.field))
}

function problemsWith(operation: PaymentOperation, draft: PaymentDraft, { from, to, virtual }: Parties): readonly Problem[] {
  const amount = amountOf(draft.amount)
  const money: readonly Finding[] = [
    ['from', accountProblem(draft.from, from, 'DEBIT')],
    ['amount', amountProblem(draft.amount)],
    ['amount', operation === 'QRIS_PAYMENT' ? rangeProblem('QRIS', amount) : undefined],
    ['amount', fundsProblem(from, amount, feeFor(operation, draft)), ['from', 'rail']],
  ]
  switch (operation) {
    case 'EXTERNAL_TRANSFER':
      return problemsOf([['bank', required(draft.bank, 'error.bank')], ['to', required(draft.to, 'error.toAccount')], ['name', required(draft.name, 'error.name')], ...money, ['rail', rangeProblem(draft.rail, amount), ['amount']]])
    case 'VA_PAYMENT':
      return problemsOf([['virtual', required(draft.virtual, 'error.virtual')], ['virtual', virtual?.status === 'ACTIVE' ? undefined : errorText('VA_NOT_FOUND')], ['virtual', virtual && from && virtual.accountNo === from.accountNo ? errorText('SAME_ACCOUNT') : undefined, ['from']], ...money])
    case 'BILL_PAYMENT':
      return problemsOf([['biller', required(draft.biller, 'error.biller')], ['reference', required(draft.reference, 'error.reference')], ...money])
    case 'QRIS_PAYMENT':
      return problemsOf([['merchant', required(draft.merchant, 'error.merchant')], ...money])
    default:
      return checkRequest(operation, draft, to)
  }
}

/**
 * What an adapter checks before it calls the bank: that its request is complete. Limits, funds and account states are
 * left to the engine on purpose, because seeing its refusals is what the channel page is for.
 */
export function checkRequest(operation: PaymentOperation, draft: PaymentDraft, to?: Account): readonly Problem[] {
  const missing = {
    from: required(draft.from, 'error.from'),
    to: required(draft.to, 'error.toAccount'),
    virtual: required(draft.virtual, 'error.virtual'),
    biller: required(draft.biller, 'error.biller'),
    reference: required(draft.reference, 'error.reference'),
    merchant: required(draft.merchant, 'error.merchant'),
    rail: chosenRail(draft) || operation === 'EXTERNAL_TRANSFER' ? undefined : words.ref('error.rail'),
    bank: required(draft.bank, 'error.bank'),
    name: required(draft.name, 'error.name'),
    terminal: required(draft.terminal, 'error.terminal'),
    amount: amountProblem(draft.amount),
    narrative: undefined,
  } satisfies Record<PaymentField, TextRef | undefined>
  const same = operation === 'TRANSFER_INTERNAL' && to?.accountNo === digitsOnly(draft.from) ? errorText('SAME_ACCOUNT') : undefined
  return problemsOf([...FIELDS[operation].map((field) => [field, missing[field]] as const), ['to', same, ['from']]])
}

const byNumber = (client: BankClient, text: string) => {
  const accountNo = digitsOnly(text)
  return accountNo.length === 12 && /^[\d\s-]+$/.test(text) ? readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined
}

/** Reads the parties again right before the review, because a balance on the screen can be old. */
export async function readParties(client: BankClient, operation: PaymentOperation, draft: PaymentDraft): Promise<Parties> {
  const fields = FIELDS[operation]
  const list = fields.includes('virtual') ? await readFresh(client, 'payments/virtual-accounts', { size: 200 }) : undefined
  const virtual = list?.items.find(({ vaNo }) => vaNo === digitsOnly(draft.virtual))
  const ownTarget = operation === 'TRANSFER_INTERNAL' || operation === 'INCOMING_CREDIT' ? draft.to : (virtual?.accountNo ?? '')
  const [from, to] = await Promise.all([fields.includes('from') ? byNumber(client, draft.from) : undefined, byNumber(client, ownTarget)])
  return { ...(from && { from }), ...(to && { to }), ...(virtual && { virtual }) }
}

/** Limits of a customer channel in words, or undefined for a channel without one. */
export const limitOn = (channel: string, operation: string) => {
  const limit = channelLimitOf(channel, operation)
  return limit && { perTransaction: rp(limit.perTransaction), daily: rp(limit.daily) }
}

export const isUnresolved = ({ status }: Pick<PaymentOrder, 'status'>): boolean => status === 'SENT' || status === 'IN_DOUBT'

