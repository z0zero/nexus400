import type { BankClient } from '@/data/client'
import type { CommandChannel, Operation, Payload } from '@/data/contract'

/** Marks a request as demo traffic. The key is stored with the command, so the label survives in the audit trail. */
const MARK = 'demo-'
export const isDemoTraffic = (requestKey: string | null): boolean => requestKey?.startsWith(MARK) ?? false

export type Lesson = 'transfer' | 'phone' | 'deposit' | 'atm' | 'noTill' | 'branch' | 'again' | 'rail' | 'refused' | 'large' | 'approve' | 'reconcile'

export interface Planned {
  /** What the command shows, and its identity in the plan. */
  lesson: Lesson
  by: string
  channel: CommandChannel
  operation: Operation
  payload: Payload
  /** Repeats the request of another entry with its key. */
  repeats?: Lesson
}

const NARRATIVE = 'Demo traffic'
const phone: Pick<Planned, 'by' | 'channel' | 'operation' | 'payload'> = {
  by: 'SVCCHNL',
  channel: 'MOBILE',
  operation: 'TRANSFER_INTERNAL',
  payload: { fromAccountNo: '001400000002', toAccountNo: '001400000003', amount: '75000.00', narrative: NARRATIVE },
}

/** A short working day: several people and channels, one refusal of each common kind, one repeated request and one approval. */
export const TRAFFIC: readonly Planned[] = [
  { lesson: 'transfer', by: 'TELLER01', channel: 'TELLER', operation: 'TRANSFER_INTERNAL', payload: { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '150000.00', narrative: NARRATIVE } },
  { lesson: 'phone', ...phone },
  { lesson: 'deposit', by: 'TELLER01', channel: 'TELLER', operation: 'CASH_DEPOSIT', payload: { accountNo: '001400000001', amount: '500000.00', narrative: NARRATIVE } },
  { lesson: 'atm', by: 'SVCCHNL', channel: 'ATM', operation: 'ATM_WITHDRAWAL', payload: { accountNo: '001400000002', amount: '100000.00', terminalId: 'SYN-ATM-01' } },
  { lesson: 'noTill', by: 'TELLER02', channel: '5250', operation: 'CASH_DEPOSIT', payload: { accountNo: '001400000003', amount: '250000.00', narrative: NARRATIVE } },
  { lesson: 'branch', by: 'TELLER21', channel: '5250', operation: 'TRANSFER_INTERNAL', payload: { fromAccountNo: '002400000001', toAccountNo: '002400000002', amount: '200000.00', narrative: NARRATIVE } },
  { lesson: 'again', ...phone, repeats: 'phone' },
  { lesson: 'rail', by: 'SVCCHNL', channel: 'RAIL', operation: 'INCOMING_CREDIT', payload: { rail: 'BIFAST', toAccountNo: '001400000003', amount: '300000.00', senderBank: 'SYNBANK1', senderName: NARRATIVE } },
  { lesson: 'refused', by: 'TELLER01', channel: 'TELLER', operation: 'CASH_WITHDRAWAL', payload: { accountNo: '001400000005', amount: '5000000.00', narrative: NARRATIVE } },
  { lesson: 'large', by: 'TELLER31', channel: 'TELLER', operation: 'TRANSFER_INTERNAL', payload: { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount: '60000000.00', narrative: NARRATIVE } },
  { lesson: 'approve', by: 'HEADTLR31', channel: 'TELLER', operation: 'APPROVE', payload: {} },
  { lesson: 'reconcile', by: 'OPER01', channel: 'TELLER', operation: 'RECONCILE', payload: {} },
]

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Sends the plan through the same command path as every page. Stops when the signal says so, and where the browser is offline. The answer is false when a command could not leave. */
export async function sendTraffic(client: BankClient, { signal, pace, onSent }: { signal: AbortSignal; pace: number; onSent: (count: number) => void }): Promise<boolean> {
  const run = crypto.randomUUID().slice(0, 8)
  const keyOf = (lesson: Lesson) => `${MARK}${run}-${lesson}`
  let approvalId: string | undefined
  for (const [index, { lesson, by, channel, operation, payload, repeats }] of TRAFFIC.entries()) {
    if (signal.aborted) return true
    // Where the large transfer did not end in a request, there is nothing to approve.
    if (lesson === 'approve' && !approvalId) continue
    const outcome = await client.demo?.senderAs(by).command(operation, (lesson === 'approve' ? { approvalId } : payload) as never, { requestKey: keyOf(repeats ?? lesson), channel })
    if (outcome?.kind === 'NOT_SENT') return false
    if (lesson === 'large' && outcome?.kind === 'RESULT') approvalId = outcome.result.approvalId ?? undefined
    onSent(index + 1)
    if (pace > 0) await pause(pace)
  }
  return true
}
