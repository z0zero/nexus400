import { useState } from 'react'
import type { JournalDetail } from '@/data/contract'
import { useIntent } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { journal } from '@/i18n/journal.id'
import { navigate } from '@/lib/router'
import { Button, ButtonRow } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { FieldRow, TextInput } from '@/ui/Field'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { contra, JournalEntries } from './lines'
import styles from './Journal.module.css'

const FORM = 'reversal-form'
const REASON = 'reversal-reason'

export function ReversalDialog({ transaction, onClose }: { transaction: JournalDetail; onClose: () => void }) {
  const t = useT(journal)
  const word = useT(common)
  const intent = useIntent()
  const [reason, setReason] = useState('')
  const [missing, setMissing] = useState(false)
  const { reference } = transaction

  const settle = (phase: Awaited<ReturnType<typeof intent.send>>) => {
    if (phase.at === 'DONE' && phase.result.approvalId) navigate(`/approvals/${phase.result.approvalId}`)
  }
  const submit = async () => {
    if (!reason.trim()) {
      setMissing(true)
      document.getElementById(REASON)?.focus()
      return
    }
    settle(await intent.send('REVERSAL', { reference, reason: reason.trim() }))
  }
  const sending = intent.phase.at === 'SENDING'
  return (
    <Dialog
      title={t('reverse.title', { reference })}
      onClose={onClose}
      locked={intent.locked}
      flush
      footer={
        <ButtonRow>
          {intent.phase.at !== 'UNKNOWN' && (
            <Button look="primary" type="submit" form={FORM} busy={sending}>
              {t('reverse.send')}
            </Button>
          )}
          {!intent.locked && <Button onClick={onClose}>{word('cancel')}</Button>}
        </ButtonRow>
      }
    >
      <IntentOutcome intent={intent} onSettled={settle} />
      <form
        id={FORM}
        className={styles.reversal}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <p>{t('reverse.body')}</p>
        <FieldRow id={REASON} label={t('reverse.reason')} hint={t('reverse.reason.hint')} error={missing ? t('reverse.reason.empty') : undefined}>
          <TextInput
            id={REASON}
            hinted
            invalid={missing}
            maxLength={140}
            readOnly={intent.locked}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              setMissing(false)
            }}
          />
        </FieldRow>
      </form>
      <JournalEntries title={t('reverse.entries')} lines={contra(transaction.lines)} />
      <p className="visually-hidden" role="status">
        {sending ? t('reverse.sending') : ''}
      </p>
    </Dialog>
  )
}
