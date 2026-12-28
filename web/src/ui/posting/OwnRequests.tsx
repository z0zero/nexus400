import type { ReactNode } from 'react'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { formatMoneyWithSymbol } from '@/lib/money'
import { LinkButton } from '../Button'
import { Notice } from '../States'

const SHOWN = 5

interface OwnRequestsProps {
  operations: readonly string[]
  /** What to do or not to do until the decision, where the usual sentence is not enough. */
  children?: ReactNode
}

/** Requests of the person on the screen that still wait for someone else, so that nobody enters the same thing twice. */
export function OwnRequests({ operations, children }: OwnRequestsProps) {
  const t = useT(nav)
  const p = useT(posting)
  const name = useNames()
  const { user, can } = useSession()
  // Whoever reads the journal may read their own requests. Nobody else can have made one.
  const pending = useRead('approvals', { status: 'PENDING', size: 200 }, { when: can('approval:read') || can('journal:read') })
  const waiting = (pending.data?.items ?? []).filter(({ maker, operation }) => maker === user?.userId && operations.includes(operation))
  if (waiting.length === 0) return null
  return (
    <div data-print="hide">
      <Notice
        tone="wait"
        title={p('own.title', { count: waiting.length })}
        actions={
          <>
            {waiting.slice(0, SHOWN).map(({ approvalId, operation, amount, currency }) => (
              <LinkButton key={approvalId} to={`/approvals/${approvalId}`}>
                <span className="mono">{approvalId}</span> {name('op', operation)}
                {amount !== null && ` ${formatMoneyWithSymbol(amount, currency ?? 'IDR')}`}
              </LinkButton>
            ))}
            {waiting.length > SHOWN && <LinkButton to="/approvals">{t('approvals')}</LinkButton>}
          </>
        }
      >
        {children ?? <p>{p('own.body')}</p>}
      </Notice>
    </div>
  )
}
