import { useState } from 'react'
import { findRoute } from '@/app/routes'
import type { IntentPhase } from '@/data/intent'
import { useSession } from '@/data/session'
import { useIntent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { useNames } from '@/i18n/useNames'
import { say } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { CommandDialog } from '@/ui/CommandDialog'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { FieldRow, TextInput } from '@/ui/Field'
import { StatusWord } from '@/ui/StatusWord'
import { isCheck, MAX_NOTE, noteProblem, type ExceptionRow } from './rules'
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
  const order = `/payments/orders/${sourceRef}`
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
          { label: t('exc.detail'), value: detailOf(row.detail), wide: true },
          row.resolvedBy !== null && { label: t('exc.resolvedBy'), value: users.find(({ userId }) => userId === row.resolvedBy)?.name ?? row.resolvedBy },
          row.resolvedAt !== null && { label: t('exc.resolvedAt'), value: formatDateTime(row.resolvedAt, language) },
          row.resolutionNote !== null && { label: t('exc.note'), value: row.resolutionNote, wide: true },
        ]}
      />
      <h3>{t('exc.meaning')}</h3>
      <p>{isCheck(type) ? t('meaning.check') : t(`meaning.${type}`)}</p>
      {sourceRef !== null && isCheck(type) && (
        <ButtonRow>
          <Button onClick={() => onRun(sourceRef)}>{t('exc.open.run', { id: sourceRef })}</Button>
        </ButtonRow>
      )}
      {sourceRef !== null && type.startsWith('RAIL_') && findRoute(order) && (
        <ButtonRow>
          <LinkButton to={order}>{t('exc.open.order')}</LinkButton>
        </ButtonRow>
      )}
    </div>
  )
}

/** What happened, what it means, and the reason with which it is closed. */
export function ExceptionDialog({ row, onRun, onClose }: ExceptionDialogProps) {
  const t = useT(reconciliation)
  const { can } = useSession()
  const intent = useIntent()
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<'EMPTY' | 'LONG'>()
  const title = t('exc.title', { id: row.exceptionId })
  if (row.status !== 'OPEN' || !can('recon:resolve'))
    return (
      <Dialog title={title} onClose={onClose}>
        <About row={row} onRun={onRun} />
        {row.status === 'OPEN' && <p className={styles.who}>{t('exc.who')}</p>}
      </Dialog>
    )
  const settled = (phase: IntentPhase) => {
    if (phase.at !== 'DONE') return
    onClose()
    say({ text: t('exc.done', { id: row.exceptionId }), tone: 'ok' })
  }
  const send = async () => {
    const found = noteProblem(note)
    setProblem(found)
    if (found) return document.getElementById(NOTE)?.focus()
    settled(await intent.send('EXCEPTION_RESOLVE', { exceptionId: row.exceptionId, note: note.trim() }))
  }
  return (
    <CommandDialog
      title={title}
      intent={intent}
      submit={t('exc.resolve')}
      onSubmit={() => void send()}
      onSettled={settled}
      onClose={onClose}
      note={t('exc.effect')}
      fields={
        <>
          <About row={row} onRun={onRun} />
          <FieldRow id={NOTE} label={t('exc.note')} error={problem && t(`exc.note.${problem}`)} hint={t('exc.note.hint', { left: Math.max(MAX_NOTE - [...note.trim()].length, 0) })}>
            <TextInput
              id={NOTE}
              hinted
              invalid={problem !== undefined}
              readOnly={intent.locked}
              value={note}
              onChange={({ target }) => {
                setNote(target.value)
                setProblem(undefined)
              }}
            />
          </FieldRow>
        </>
      }
    />
  )
}
