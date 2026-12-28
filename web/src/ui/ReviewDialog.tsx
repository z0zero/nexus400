import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import type { IntentPhase } from '@/data/intent'
import { Button, ButtonRow } from './Button'
import { Dialog } from './Dialog'
import { Facts, type Fact } from './Facts'
import styles from './Review.module.css'

interface ReviewDialogProps {
  title: string
  phase: IntentPhase['at']
  facts: readonly (Fact | false | undefined)[]
  /** What happens on sending: posted at once, or an approval request. */
  note: string
  submit: string
  onSubmit: () => void
  onChange: () => void
  size?: 'normal' | 'wide'
  /** The entries, or whatever else the request would change. */
  children?: ReactNode
}

/** Last look before a command is sent. It is open only during review and sending; the page shows every other outcome. */
export function ReviewDialog({ title, phase, facts, note, submit, onSubmit, onChange, size, children }: ReviewDialogProps) {
  const t = useT(common)
  const sending = phase === 'SENDING'
  if (phase !== 'REVIEW' && !sending) return null
  return (
    <Dialog
      title={title}
      size={size}
      onClose={onChange}
      locked={sending}
      flush
      footer={
        <ButtonRow>
          <Button look="primary" busy={sending} onClick={onSubmit}>
            {submit}
          </Button>
          <Button aria-disabled={sending || undefined} onClick={() => !sending && onChange()}>
            {t('change')}
          </Button>
        </ButtonRow>
      }
    >
      <div className={styles.facts}>
        <Facts layout="pairs" items={facts} />
      </div>
      {children}
      <p className={styles.note} role="status">
        {sending ? t('send.sending') : note}
      </p>
    </Dialog>
  )
}
