type StepId = 'send' | 'check' | 'claim' | 'day' | 'accounts' | 'account' | 'authority' | 'journal' | 'outgoing' | 'record' | 'ask' | 'settle' | 'answer'

export interface Stage {
  title: 'before' | 'first' | 'first.external' | 'ask' | 'second' | 'after'
  stops: 'before' | 'first' | 'ask' | 'second' | 'after'
  steps: readonly { id: StepId; rule?: string }[]
  /** The stage is a transaction and ends with this commit. */
  commit?: 'first' | 'second'
}

const before: Stage = {
  title: 'before',
  stops: 'before',
  steps: [
    { id: 'send', rule: 'CMD-REQUEST-KEY' },
    { id: 'check', rule: 'CMD-CHECK-ORDER' },
  ],
}
const after: Stage = { title: 'after', stops: 'after', steps: [{ id: 'answer', rule: 'CMD-OUTCOME-UNKNOWN' }] }

/** The two transfers of the bank. A payment to another bank needs a second transaction, because a network cannot be rolled back. */
export const FLOWS: Readonly<Record<'internal' | 'external', readonly Stage[]>> = {
  internal: [
    before,
    {
      title: 'first',
      stops: 'first',
      steps: [
        { id: 'claim', rule: 'CMD-IDEMPOTENCY' },
        { id: 'day', rule: 'CMD-OPEN-DAY' },
        { id: 'accounts', rule: 'CMD-LOCK-ORDER' },
        { id: 'authority', rule: 'CTL-AUTHORITY' },
        { id: 'journal', rule: 'POST-TRF' },
        { id: 'record', rule: 'CMD-AUDIT' },
      ],
      commit: 'first',
    },
    after,
  ],
  external: [
    before,
    {
      title: 'first.external',
      stops: 'first',
      steps: [
        { id: 'claim', rule: 'CMD-IDEMPOTENCY' },
        { id: 'day', rule: 'CMD-OPEN-DAY' },
        { id: 'account', rule: 'PAY-RAIL-RANGE' },
        { id: 'authority', rule: 'CTL-AUTHORITY' },
        { id: 'outgoing', rule: 'POST-EXO' },
        { id: 'record', rule: 'CMD-AUDIT' },
      ],
      commit: 'first',
    },
    { title: 'ask', stops: 'ask', steps: [{ id: 'ask', rule: 'PAY-ORDER' }] },
    { title: 'second', stops: 'second', steps: [{ id: 'settle', rule: 'PAY-ANSWER' }], commit: 'second' },
    after,
  ],
}
