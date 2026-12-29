import { useSession } from '@/data/session'
import { useRecordIntent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { useNames } from '@/i18n/useNames'
import { say } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { AccessNote, useAccess } from '@/ui/Access'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { ReasonField, useReason } from '@/ui/posting/ReasonField'
import { StatusWord } from '@/ui/StatusWord'
import { isCheck, type ExceptionRow } from './rules'
import { useDetail } from './useDetail'
import styles from './Reconciliation.module.css'

const NOTE = 'exception-note'

interface ExceptionDialogProps {
  row: ExceptionRow
  onRun: (reconId: string) => void
  onClose: () => void
}

function About({ row, onRun }: Pick<ExceptionDialogProps, 'row' | 'onRun'>) {
  const t = useT(reconciliation)
  const name = useNames()
  const language = useLanguage()
  const detailOf = useDetail()
  const { users } = useSession()
  const { type, sourceRef } = row
  return (
    <div className={styles.about}>
      <Facts
        items={[
          { label: t('exc.status'), value: <StatusWord code={row.status} /> },
          row.amount !== null && { label: t('exc.amount'), value: <strong>{row.currency ? `${formatMoney(row.amount, row.currency)} ${row.currency}` : formatMoney(row.amount, 'IDR')}</strong> },
          { label: t('exc.branch'), value: row.branch ? name('branch', row.branch) : t('exc.bank') },
          { label: t('exc.date'), value: formatDate(row.businessDate, language) },
          { label: t('exc.opened'), value: formatDateTime(row.openedAt, language) },
          sourceRef !== null && { label: t('exc.source'), value: <span className="mono">{sourceRef}</span> },
          { label: t('exc.detail'), value: detailOf(row.detail, sourceRef), wide: true },
          row.resolvedBy !== null && { label: t('exc.resolvedBy'), value: users.find(({ userId }) => userId === row.resolvedBy)?.name ?? row.resolvedBy },
          row.resolvedAt !== null && { label: t('exc.resolvedAt'), value: formatDateTime(row.resolvedAt, language) },
          row.status === 'RESOLVED' && { label: t('exc.note'), value: row.resolutionNote ?? t('exc.byOrder'), wide: true },
        ]}
      />
      <h3>{t('exc.meaning')}</h3>
      <p>{isCheck(type) ? t('meaning.check') : t(`meaning.${type}`)}</p>
      {sourceRef !== null && isCheck(type) && (
        <ButtonRow>
          <Button onClick={() => onRun(sourceRef)}>{t('exc.open.run', { id: sourceRef })}</Button>
        </ButtonRow>
      )}
      {sourceRef !== null && type.startsWith('RAIL_') && (
        <ButtonRow>
          <LinkButton to={`/payments/orders/${sourceRef}`}>{t('exc.open.order')}</LinkButton>
        </ButtonRow>
      )}
      {sourceRef !== null && type === 'CASH_DIFFERENCE' && (
        <ButtonRow>
          <LinkButton to={`/journal/${sourceRef}`}>{t('exc.open.journal')}</LinkButton>
        </ButtonRow>
      )}
    </div>
  )
}

/** What happened, what it means, and the reason with which it is closed. */
export function ExceptionDialog({ row, onRun, onClose }: ExceptionDialogProps) {
  const t = useT(reconciliation)
  const access = useAccess('recon:resolve')
  const intent = useRecordIntent('EXCEPTION_RESOLVE', row.exceptionId)
  const reason = useReason(NOTE)
  const title = t('exc.title', { id: row.exceptionId })
  // An open outcome is shown even when the list already says that the exception is closed.
  if ((row.status !== 'OPEN' && !intent.locked) || !access.allowed)
    return (
      <Dialog title={title} onClose={onClose}>
        <About row={row} onRun={onRun} />
        {row.status === 'OPEN' && (
          <div className={styles.who}>
            <AccessNote access={access} />
          </div>
        )}
      </Dialog>
    )
  return (
    <CommandDialog
      title={title}
      operation="EXCEPTION_RESOLVE"
      intent={intent}
      submit={t('exc.resolve')}
      note={t('exc.effect')}
      payload={() => {
        const note = reason.read()
        return note ? { exceptionId: row.exceptionId, note } : undefined
      }}
      onClose={onClose}
      onPosted={() => say({ text: t('exc.done', { id: row.exceptionId }), tone: 'ok' })}
    >
      <About row={row} onRun={onRun} />
      <ReasonField id={NOTE} reason={reason} readOnly={intent.locked} hint={t('exc.note.hint')} />
    </CommandDialog>
  )
}
