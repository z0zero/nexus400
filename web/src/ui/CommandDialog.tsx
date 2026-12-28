import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import type { IntentPhase } from '@/data/intent'
import type { IntentControls } from '@/data/useIntent'
import { Button, ButtonRow } from './Button'
import { Dialog } from './Dialog'
import { IntentOutcome } from './IntentOutcome'
import styles from './Review.module.css'

interface CommandDialogProps {
  title: string
  intent: IntentControls
  submit: string
  onSubmit: () => void
  onSettled: (phase: IntentPhase) => void
  onClose: () => void
  /** Fields and explanation. Enter in a field submits. */
  fields: ReactNode
  /** The entries, shown edge to edge below the fields. */
  children?: ReactNode
  note?: string
  size?: 'normal' | 'wide'
}

const FORM = 'command-form'

/** A small command in one step. Its outcome stays in the dialog, and an open outcome keeps the dialog open. */
export function CommandDialog({ title, intent, submit, onSubmit, onSettled, onClose, fields, children, note, size }: CommandDialogProps) {
  const t = useT(common)
  const sending = intent.phase.at === 'SENDING'
  return (
    <Dialog
      title={title}
      size={size}
      onClose={onClose}
      locked={intent.locked}
      flush
      footer={
        intent.phase.at !== 'UNKNOWN' && (
          <ButtonRow>
            <Button look="primary" type="submit" form={FORM} busy={sending}>
              {submit}
            </Button>
            {!intent.locked && <Button onClick={onClose}>{t('cancel')}</Button>}
          </ButtonRow>
        )
      }
    >
      <IntentOutcome intent={intent} onSettled={onSettled} />
      <form
        id={FORM}
        className={styles.body}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        {fields}
      </form>
      {children}
      {note && !sending && <p className={styles.note}>{note}</p>}
      <p className="visually-hidden" role="status">
        {sending ? t('send.sending') : ''}
      </p>
    </Dialog>
  )
}
