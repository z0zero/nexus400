import type { ApprovalDetail } from '@/data/contract'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { LinkButton } from '@/ui/Button'
import { Notice } from '@/ui/States'

export function usePerson(): (userId: string | null | undefined) => string {
  const { users } = useSession()
  return (userId) => users.find((user) => user.userId === userId)?.name ?? userId ?? ''
}

/** A request about this order or item that still waits, so that nobody asks for the same thing twice. */
export function WaitingRequest({ approval }: { approval: ApprovalDetail }) {
  const t = useT(words)
  const person = usePerson()
  return (
    <Notice tone="wait" title={t('waiting.title')} actions={<LinkButton to={`/approvals/${approval.approvalId}`}>{t('waiting.open', { id: approval.approvalId })}</LinkButton>}>
      <p>{t('waiting.body', { name: person(approval.maker) })}</p>
    </Notice>
  )
}
