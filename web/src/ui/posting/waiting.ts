import type { BankClient } from '@/data/client'
import { readAll, useCollected } from '@/data/collect'
import type { ApprovalDetail } from '@/data/contract'
import type { IntentPhase } from '@/data/intent'
import { useSession } from '@/data/session'

/** The list does not say what a request is about, so the payload of each one is read as well. */
async function readWaiting(client: BankClient, operation: string, signal: AbortSignal): Promise<readonly ApprovalDetail[]> {
  const pending = await readAll(client, 'approvals', { status: 'PENDING' }, signal)
  return Promise.all(pending.filter((approval) => approval.operation === operation).map(({ approvalId }) => client.read('approvals/{approvalId}', { approvalId }, signal)))
}

/** Whoever reads the journal may read requests of their own. Nobody else can have made one. */
export function useReadsRequests(): boolean {
  const { can } = useSession()
  return can('approval:read') || can('journal:read')
}

/** The request about one record that still waits for a second person, as far as the user may see it. */
export function useWaiting(operation: string, about: (approval: ApprovalDetail) => boolean): ApprovalDetail | undefined {
  return useCollected('waiting requests', operation, readWaiting, useReadsRequests()).data?.find(about)
}

/** Nothing was sent, or the answer has been shown. Only then may a page put something else in place of the form. */
export const isIdle = ({ at }: IntentPhase): boolean => at === 'DRAFT' || at === 'DONE'
