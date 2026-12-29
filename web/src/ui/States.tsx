import { useEffect, useRef, type ReactNode } from 'react'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import { useNames } from '@/i18n/useNames'
import { useRoleList } from '@/i18n/useRoleList'
import { rolesWith } from '@/data/catalog'
import type { ClientFailure } from '@/data/client'
import type { QueryState } from '@/data/query'
import { useSession } from '@/data/session'
import { ActAs } from './ActAs'
import { Button } from './Button'
import { CopyButton } from './CopyButton'
import { cx } from './cx'
import { RuleLink } from './RuleLink'
import { StateHeading } from './StateHeading'
import styles from './States.module.css'

/** Nothing to show, and what would fill it. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={styles.state}>
      <StateHeading>{title}</StateHeading>
      {children && <p>{children}</p>}
      {action && <div className={styles.actions}>{action}</div>}
    </div>
  )
}

export function LoadingState({ label }: { label?: string }) {
  const t = useT(common)
  return (
    <p className={styles.loading} role="status">
      {label ?? t('loading.title')}
    </p>
  )
}

interface NoticeProps {
  tone?: 'fail' | 'unknown' | 'wait' | 'posted'
  title: string
  children?: ReactNode
  actions?: ReactNode
  /** Moves focus here when it appears, for results a person must not miss. */
  takeFocus?: boolean
}

export function Notice({ tone, title, children, actions, takeFocus }: NoticeProps) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (takeFocus) box.current?.focus()
  }, [takeFocus])
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label={title} className={cx(styles.state, styles.notice, tone && styles[tone])}>
      <StateHeading>{title}</StateHeading>
      {children}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  )
}

/** Says who has the right that is missing, and in the demo offers those people. One of the permissions is enough. */
export function DeniedState({ permissions }: { permissions: readonly string[] }) {
  const t = useT(common)
  const name = useNames()
  const list = useRoleList()
  const { user, usersOf } = useSession()
  const roles = rolesWith(...permissions)
  return (
    <div className={styles.state}>
      <h2>{t('denied.title')}</h2>
      <p>
        {t('denied.body', { role: name('role', user?.role ?? '') })} {roles.length > 0 && t('denied.who', { roles: list(roles) })}
      </p>
      <ActAs users={usersOf(roles)} />
    </div>
  )
}

/** reading: a page could not load. Otherwise a command stayed in this browser and the entries are kept. */
export function OfflineState({ onRetry, reading, kept }: { onRetry?: () => void; reading?: boolean; kept?: boolean }) {
  const t = useT(common)
  return (
    <Notice tone="wait" title={t('offline.title')} takeFocus={!kept} actions={onRetry && <Button onClick={onRetry}>{t('tryAgain')}</Button>}>
      <p>{t(reading ? 'offline.reading' : 'offline.body')}</p>
    </Notice>
  )
}

export function ConflictState({ actions }: { actions?: ReactNode }) {
  const t = useT(common)
  return (
    <Notice tone="fail" title={t('conflict.title')} takeFocus actions={actions}>
      <p>{t('conflict.body')}</p>
    </Notice>
  )
}

/** A definitive refusal or failure from the catalogue. The identifier matches the 5250 message. */
export function FailedState({ symbol, detail, actions, takeFocus }: { symbol?: string; detail?: ReactNode; actions?: ReactNode; takeFocus?: boolean }) {
  const t = useT(common)
  const text = useText()
  return (
    <Notice tone="fail" title={symbol ? text(errorText(symbol)) : t('failed.title')} takeFocus={takeFocus} actions={actions}>
      {detail ? <p>{detail}</p> : !symbol && <p>{t('failed.body')}</p>}
      {symbol && (
        <p>
          <span className="mono">{errorEntry(symbol).code}</span> <RuleLink error={symbol} />
        </p>
      )}
    </Notice>
  )
}

interface OutcomeUnknownProps {
  requestKey: string
  checked: boolean
  unreachable?: boolean
  /** Why the last repetition was turned away. It says nothing about the first request. */
  refusal?: string
  onCheck: () => void
  onRetry: () => void
}

/** Never called a failure: the request may have posted. Sending it again is offered only after the bank was asked, and keeps the key. */
export function OutcomeUnknownState({ requestKey, checked, unreachable, refusal, onCheck, onRetry }: OutcomeUnknownProps) {
  const t = useT(common)
  const text = useText()
  return (
    <Notice
      tone="unknown"
      title={t('unknown.title')}
      takeFocus
      actions={
        <>
          <Button look={checked ? 'plain' : 'primary'} onClick={onCheck}>
            {t('unknown.check')}
          </Button>
          {checked && (
            <Button look="primary" onClick={onRetry}>
              {t('unknown.retry')}
            </Button>
          )}
        </>
      }
    >
      {refusal && <p>{t('unknown.refusal', { answer: text(errorText(refusal)) })}</p>}
      <p role="status">{t(checked ? 'unknown.notFound' : unreachable ? 'unknown.unreachable' : 'unknown.body')}</p>
      <p className={styles.key}>
        {t('unknown.key')} <span className="mono">{requestKey}</span> <CopyButton value={requestKey} />
      </p>
    </Notice>
  )
}

export function failureView(failure: ClientFailure, permission: string | undefined, retry: () => void, kept = false): ReactNode {
  if (failure.kind === 'OFFLINE') return <OfflineState onRetry={retry} reading kept={kept} />
  if (failure.kind === 'DENIED') return <DeniedState permissions={permission ? [permission] : []} />
  return <RetryableFailure symbol={failure.symbol} onRetry={retry} />
}

function RetryableFailure({ symbol, onRetry }: { symbol?: string; onRetry: () => void }) {
  const t = useT(common)
  return <FailedState symbol={symbol} actions={<Button onClick={onRetry}>{t('tryAgain')}</Button>} />
}

interface ReadyProps<T> {
  query: QueryState<T> & { reload: () => Promise<void> }
  permission?: string
  /** Shown instead of an error when the record does not exist. */
  missing?: ReactNode
  children: (data: T) => ReactNode
}

/** Picks the right state for a query. Data stays on screen while it is read again. */
export function Ready<T>({ query, permission, missing, children }: ReadyProps<T>) {
  const { data, failure, reload } = query
  if (failure?.kind === 'NOT_FOUND' && missing) return missing
  if (failure && (data === undefined || failure.kind === 'DENIED')) return failureView(failure, permission, () => void reload())
  if (data === undefined) return <LoadingState />
  return (
    <>
      {failure && failureView(failure, permission, () => void reload(), true)}
      {children(data)}
    </>
  )
}
