import type { ServiceChannel, Schemas } from '@/data/contract'
import { persistentStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import { workDesks, type WorkDesk } from '@/ui/posting/useWork'
import { EMPTY_PAYROLL } from './payroll'
import { EMPTY_PAYMENT, type PaymentDraft, type PaymentOperation } from './rules'

/** One draft per person and kind of payment. An adapter has its own drafts, whoever looks at them. */
const payments = workDesks<PaymentDraft>('pay', EMPTY_PAYMENT)
export const paymentDesk = (operation: PaymentOperation, owner: string): WorkDesk<PaymentDraft> => payments(`${operation}.${owner}`)

export const payrollDesk = workDesks('pay.payroll', EMPTY_PAYROLL)

/** What the back office found out about an order that has no answer. */
export interface OutcomeDraft {
  outcome: '' | 'SETTLED' | 'REJECTED'
}
export const EMPTY_OUTCOME: OutcomeDraft = { outcome: '' }
export const orderDesk = workDesks('pay.order', EMPTY_OUTCOME)

export interface SuspenseDraft {
  action: '' | 'CREDIT_ACCOUNT' | 'RETURN'
  account: string
}
export const EMPTY_SUSPENSE: SuspenseDraft = { action: '', account: '' }
export const suspenseDesk = workDesks('pay.suspense', EMPTY_SUSPENSE)

/** What an adapter sent and what the bank answered. The bank keeps the result, this tab keeps the conversation. */
export interface Exchange {
  id: string
  at: string
  requestKey: string
  channel: ServiceChannel
  operation: PaymentOperation
  payload: Readonly<Record<string, unknown>>
  status: string
  reference: string | null
  replayed: boolean
  detail: Schemas['CommandDetail'] | null
  /** Catalogue symbol of a refusal. */
  error: string | null
}

const isExchange = (value: unknown): value is Exchange => typeof value === 'object' && value !== null && typeof (value as Exchange).id === 'string' && typeof (value as Exchange).payload === 'object'
const isLog = (value: unknown): value is readonly Exchange[] => Array.isArray(value) && value.every(isExchange)

let log: Store<readonly Exchange[]> | undefined
onWorkspaceReset(() => {
  log = undefined
})
export const exchanges = (): Store<readonly Exchange[]> => (log ??= persistentStore<readonly Exchange[]>(workspaceSlot('pay.exchanges', isLog), []))

const KEPT = 30
export const keepExchange = (entry: Exchange): void => exchanges().set((entries) => [entry, ...entries].slice(0, KEPT))
