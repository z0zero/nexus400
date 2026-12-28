import type { BankClient } from '@/data/client'
import { readAll, useCollected } from '@/data/collect'
import type { Approval, Operation } from '@/data/contract'
import { useSession } from '@/data/session'
import { accounts } from '@/i18n/accounts.id'
import { useT } from '@/i18n/core'
import { ApprovalTable } from '@/pages/approvals/ApprovalTable'
import { Identifier } from '@/ui/Identifier'
import { textOf } from '@/ui/posting/payload'
import { Section } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { concerns } from './rules'
import styles from './Accounts.module.css'

interface Pending {
  request: Approval
  /** Text with every number the request is about. */
  about: string
}

/** The summary of a loan application gives a name but no number, and names repeat. Its details have both numbers. */
async function readPending(client: BankClient, _: object, signal: AbortSignal): Promise<readonly Pending[]> {
  const requests = await readAll(client, 'approvals', { status: 'PENDING' }, signal)
  return Promise.all(
    requests.map(async (request) => {
      if (request.operation !== 'LOAN_ORIGINATE') return { request, about: request.summary }
      const { payload } = await client.read('approvals/{approvalId}', { approvalId: request.approvalId }, signal)
      return { request, about: `${textOf(payload, 'cifNo')} ${textOf(payload, 'settlementAccountNo')}` }
    }),
  )
}

/** Requests that wait for a decision. A role that approves sees all of them, the others see their own. */
function usePending() {
  const { can } = useSession()
  const seesAll = can('approval:read')
  const visible = seesAll || can('journal:read')
  return { seesAll, visible, query: useCollected('pending requests', {}, readPending, visible) }
}

/** Says that someone already asked for this. The bank would take a second request and refuse it on approval. */
export function AlreadyAsked({ operation, number }: { operation: Operation; number: string }) {
  const t = useT(accounts)
  const { query } = usePending()
  const found = query.data?.find(({ request, about }) => request.operation === operation && concerns(about, [number]))
  return (
    found && (
      <p className={styles.asked}>
        {t('requests.already')} <Identifier value={found.request.approvalId} to={`/approvals/${found.request.approvalId}`} />
      </p>
    )
  )
}

/** Requests that wait for a decision about these customers, accounts or holds. Until then nothing has changed. */
export function OpenRequests({ numbers }: { numbers: readonly string[] }) {
  const t = useT(accounts)
  const { seesAll, visible, query } = usePending()
  if (!visible) return null
  const found = query.data?.filter(({ about }) => concerns(about, numbers)).map(({ request }) => request) ?? []
  return (
    <Section title={t('requests')} note={query.data && t('requests.count', { count: found.length })} flush={found.length > 0}>
      <Ready query={query}>
        {() =>
          found.length > 0 ? (
            <ApprovalTable rows={found} />
          ) : (
            <p>{t(seesAll ? 'requests.none' : 'requests.noneOwn')}</p>
          )
        }
      </Ready>
    </Section>
  )
}
