import type { Outcome } from './compare'

/** One changed value, to show that the comparison would notice it. The tests and the page use the same changes. */
export const MUTATIONS = ['balance', 'amount', 'side', 'error', 'field', 'status', 'items'] as const
export type Mutation = (typeof MUTATIONS)[number]

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] extends object ? Mutable<T[Key]> : T[Key] }

const withOneMore = (amount: string): string => `${BigInt(amount.split('.')[0]!) + 1n}.${amount.split('.')[1]!}`

/** The changed copy, or nothing when the scenario has no such value, for example no journal. */
export function mutate(outcome: Outcome, mutation: Mutation): { outcome: Outcome; path: string } | undefined {
  const copy = JSON.parse(JSON.stringify(outcome)) as Mutable<Outcome>
  const [account] = copy.accounts
  const [journal] = copy.journals
  const line = journal?.lines[0]
  const refused = copy.steps.find(({ error }) => typeof error === 'string')
  const [batch] = copy.batches
  const answered = copy.steps.find(({ status }) => status !== undefined)
  const done = (path: string) => ({ outcome: copy as unknown as Outcome, path })
  if (mutation === 'balance' && account) {
    account.ledger = withOneMore(account.ledger)
    return done(`accounts.${account.accountNo}.ledger`)
  }
  if (mutation === 'amount' && journal && line) {
    line.amount = withOneMore(line.amount)
    return done(`journals.${journal.label}.lines[0].amount`)
  }
  if (mutation === 'side' && journal && line) {
    line.drCr = line.drCr === 'D' ? 'C' : 'D'
    return done(`journals.${journal.label}.lines[0].drCr`)
  }
  if (mutation === 'error' && refused) {
    refused.error = refused.error === 'VALIDATION_FAILED' ? 'FORBIDDEN' : 'VALIDATION_FAILED'
    return done(`steps.${refused.id}.error`)
  }
  if (mutation === 'field' && refused) {
    refused.field = refused.field === 'amount' ? 'accountNo' : 'amount'
    return done(`steps.${refused.id}.field`)
  }
  if (mutation === 'status' && answered) {
    answered.status = answered.status === 'REJECTED' ? 'POSTED' : 'REJECTED'
    return done(`steps.${answered.id}.status`)
  }
  if (mutation === 'items' && batch) {
    const [name, state, items, journals] = batch.steps[0]!.split(':')
    batch.steps[0] = [name, state, Number(items) + 1, journals].join(':')
    return done(`batches.${batch.kind} ${batch.businessDate}.steps[0]`)
  }
  return undefined
}
