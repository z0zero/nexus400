import type { BankClient, CommandOutcome, CommandSender } from '@/data/client'
import type { PayloadOf, ServiceChannel } from '@/data/contract'
import { exchanges, keepExchange, type Exchange } from './desks'
import { EMPTY_PAYMENT, type PaymentDraft, type PaymentOperation } from './rules'

export const CHANNELS = ['ATM', 'MOBILE', 'WEB', 'RAIL'] as const satisfies readonly ServiceChannel[]

const answerOf = (outcome: CommandOutcome): Pick<Exchange, 'status' | 'reference' | 'replayed' | 'detail' | 'error'> => {
  if (outcome.kind !== 'RESULT') return { status: outcome.kind, reference: null, replayed: false, detail: null, error: null }
  const { status, reference, replayed, result, error } = outcome.result
  return { status, reference: reference ?? null, replayed, detail: (result as Exchange['detail']) ?? null, error: error?.symbol ?? null }
}

/** The adapter with a notebook: every request and its answer is written down, a repeated one included. */
export function recordingAdapter(adapters: CommandSender, channel: ServiceChannel): CommandSender {
  return {
    async command(operation, payload, options) {
      const outcome = await adapters.command(operation, payload, options)
      const at = new Date().toISOString()
      keepExchange({ id: `${options.requestKey}.${at}.${exchanges().get().length}`, at, requestKey: options.requestKey, channel, operation: operation as PaymentOperation, payload: payload as Exchange['payload'], ...answerOf(outcome) })
      return outcome
    },
    async storedResult(requestKey) {
      const result = await adapters.storedResult(requestKey)
      if (result) exchanges().set((entries) => entries.map((entry) => (entry.requestKey === requestKey && entry.status === 'UNKNOWN' ? { ...entry, ...answerOf({ kind: 'RESULT', result }) } : entry)))
      return result
    },
  }
}

/** Sends exactly the same request once more, as a network does when it lost the answer. */
export const repeat = (client: BankClient, { channel, operation, payload, requestKey }: Exchange): Promise<CommandOutcome> | undefined =>
  client.demo && recordingAdapter(client.demo.senderAs(), channel).command(operation, payload as PayloadOf<PaymentOperation>, { requestKey, channel })

export type ExampleName = 'plain' | 'limit' | 'suspense' | 'rejected' | 'doubt'

const draft = (fields: Partial<PaymentDraft>): PaymentDraft => ({ ...EMPTY_PAYMENT, ...fields })
const DINA = '001400000001'
const otherBank = { from: DINA, bank: 'Synthetic Bank', name: 'Synthetic Beneficiary', amount: '1.000.000' }
const incoming = { rail: 'BIFAST', bank: 'Synthetic Bank', name: 'Synthetic Sender', amount: '750.000' }

/** Requests worth trying, with accounts of the seed data. */
export const EXAMPLES: Readonly<Record<PaymentOperation, readonly { name: ExampleName; draft: PaymentDraft }[]>> = {
  ATM_WITHDRAWAL: [
    { name: 'plain', draft: draft({ terminal: 'SYN-ATM-01', from: DINA, amount: '500.000' }) },
    { name: 'limit', draft: draft({ terminal: 'SYN-ATM-01', from: DINA, amount: '3.000.000' }) },
  ],
  TRANSFER_INTERNAL: [{ name: 'plain', draft: draft({ from: DINA, to: '001400000002', amount: '250.000' }) }],
  VA_PAYMENT: [{ name: 'plain', draft: draft({ virtual: '88001000000001', from: DINA, amount: '1.000.000' }) }],
  BILL_PAYMENT: [{ name: 'plain', draft: draft({ biller: 'PWR01', reference: 'SYN-2026-01', from: DINA, amount: '350.000' }) }],
  QRIS_PAYMENT: [{ name: 'plain', draft: draft({ merchant: 'QR0001', from: DINA, amount: '45.000' }) }],
  EXTERNAL_TRANSFER: [
    { name: 'plain', draft: draft({ ...otherBank, to: '1234567890' }) },
    { name: 'rejected', draft: draft({ ...otherBank, to: '1234567999' }) },
    { name: 'doubt', draft: draft({ ...otherBank, to: '1234567888' }) },
  ],
  INCOMING_CREDIT: [
    { name: 'plain', draft: draft({ ...incoming, to: DINA }) },
    { name: 'suspense', draft: draft({ ...incoming, to: '001400009999' }) },
  ],
}
