import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { payments as words } from '@/i18n/payments.id'
import { useNames } from '@/i18n/useNames'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { textOf } from '@/ui/posting/payload'
import { Notice } from '@/ui/States'
import styles from './Payments.module.css'

export function usePerson(): (userId: string | null | undefined) => string {
  const { users } = useSession()
  return (userId) => users.find((user) => user.userId === userId)?.name ?? userId ?? ''
}

/** Why the person on the screen cannot do this, and in the demo the people who can. */
export function SomeoneElse({ reason, permission, except }: { reason: string; permission: string; except?: string }) {
  const t = useT(approvals)
  const name = useNames()
  const { candidatesFor, actAs } = useSession()
  return (
    <div className={styles.stack}>
      <p>{reason}</p>
      {actAs && (
        <ButtonRow>
          {candidatesFor(permission, except).map((user) => (
            <Button key={user.userId} onClick={() => actAs(user.userId)}>
              {t('actAs', { name: user.name, role: name('role', user.role) })}
            </Button>
          ))}
        </ButtonRow>
      )}
    </div>
  )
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
