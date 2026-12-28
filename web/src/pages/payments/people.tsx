import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { LinkButton } from '@/ui/Button'
import { textOf } from '@/ui/posting/payload'
import { Notice } from '@/ui/States'

export function usePerson(): (userId: string | null | undefined) => string {
  const { users } = useSession()
  return (userId) => users.find((user) => user.userId === userId)?.name ?? userId ?? ''
}

function WaitingRequest({ approvalId, field, value }: { approvalId: string; field: string; value: string }) {
  const t = useT(words)
  const person = usePerson()
  const { data } = useRead('approvals/{approvalId}', { approvalId })
  if (!data || textOf(data.payload, field) !== value) return null
  return (
    <Notice tone="wait" title={t('waiting.title')} actions={<LinkButton to={`/approvals/${approvalId}`}>{t('waiting.open', { id: approvalId })}</LinkButton>}>
      <p>{t('waiting.body', { name: person(data.maker) })}</p>
    </Notice>
  )
}

/** Requests about this order or item that still wait, so that nobody asks for the same thing twice. */
export function WaitingRequests({ operation, field, value }: { operation: string; field: string; value: string }) {
  const { can } = useSession()
  const { data } = useRead('approvals', { status: 'PENDING', size: 200 }, { when: can('approval:read') })
  return (data?.items ?? []).filter((approval) => approval.operation === operation).map(({ approvalId }) => <WaitingRequest key={approvalId} approvalId={approvalId} field={field} value={value} />)
}
