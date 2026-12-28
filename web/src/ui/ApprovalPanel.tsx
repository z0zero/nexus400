import { useState } from 'react'
import type { ActingUser } from '@/data/client'
import type { IntentPhase } from '@/data/intent'
import { useIntent } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import { Button, ButtonRow } from './Button'
import { FieldRow, TextInput } from './Field'
import { IntentOutcome } from './IntentOutcome'

interface ApprovalPanelProps {
  approvalId: string
  /** Why the current user cannot decide. */
  obstacle?: string
  /** Demo users who can, offered next to the obstacle. */
  deciders: readonly ActingUser[]
  onActAs?: (userId: string) => void
  onDecided?: (phase: IntentPhase) => void
}

const REASON = 'rejection-reason'

/** Approve or reject with one request key per decision. The maker sees who can decide instead of dead buttons. */
export function ApprovalPanel({ approvalId, obstacle, deciders, onActAs, onDecided }: ApprovalPanelProps) {
  const t = useT(approvals)
  const word = useT(common)
  const name = useNames()
  const intent = useIntent()
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [missing, setMissing] = useState(false)
  const sending = intent.phase.at === 'SENDING'
  const settle = (phase: IntentPhase) => {
    if (phase.at === 'DONE') onDecided?.(phase)
  }

  if (obstacle) {
    return (
      <>
        <p>{obstacle}</p>
        {onActAs && (
          <ButtonRow>
            {deciders.map((user) => (
              <Button key={user.userId} onClick={() => onActAs(user.userId)}>
                {t('actAs', { name: user.name, role: name('role', user.role) })}
              </Button>
            ))}
          </ButtonRow>
        )}
      </>
    )
  }

  const reject = async () => {
    if (!reason.trim()) {
      setMissing(true)
      document.getElementById(REASON)?.focus()
      return
    }
    settle(await intent.send('REJECT', { approvalId, reason: reason.trim() }))
  }
  return (
    <>
      <IntentOutcome intent={intent} onSettled={settle} />
      {rejecting ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void reject()
          }}
        >
          <FieldRow id={REASON} label={t('reject.reason')} error={missing ? t('reject.reason.empty') : undefined}>
            <TextInput
              id={REASON}
              autoFocus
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
          <ButtonRow>
            <Button type="submit" look="primary" busy={sending}>
              {t('reject.send')}
            </Button>
            {!intent.locked && <Button onClick={() => setRejecting(false)}>{word('cancel')}</Button>}
          </ButtonRow>
        </form>
      ) : (
        intent.phase.at !== 'UNKNOWN' && (
          <ButtonRow>
            <Button look="primary" busy={sending} onClick={() => void intent.send('APPROVE', { approvalId }).then(settle)}>
              {t('approve')}
            </Button>
            <Button aria-disabled={sending || undefined} onClick={() => !sending && setRejecting(true)}>
              {t('reject')}
            </Button>
          </ButtonRow>
        )
      )}
      <p className="visually-hidden" role="status">
        {sending ? t('deciding') : ''}
      </p>
    </>
  )
}
