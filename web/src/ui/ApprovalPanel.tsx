import { useState } from 'react'
import type { ActingUser } from '@/data/client'
import type { IntentPhase } from '@/data/intent'
import { useIntent } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { Button, ButtonRow } from './Button'
import { IntentOutcome } from './IntentOutcome'
import { ReasonField, useReason } from './posting/ReasonField'

interface ApprovalPanelProps {
  approvalId: string
  /** Why the current user cannot decide. */
  obstacle?: string
  /** What to know before deciding, beside the buttons. */
  note?: string
  /** Demo users who can, offered next to the obstacle. */
  deciders: readonly ActingUser[]
  onActAs?: (userId: string) => void
  onDecided?: (phase: IntentPhase) => void
}

const REASON = 'rejection-reason'

/** Approve or reject with one request key per decision. The maker sees who can decide instead of dead buttons. */
export function ApprovalPanel({ approvalId, obstacle, note, deciders, onActAs, onDecided }: ApprovalPanelProps) {
  const t = useT(approvals)
  const word = useT(common)
  const p = useT(posting)
  const name = useNames()
  const intent = useIntent()
  const [rejecting, setRejecting] = useState(false)
  const reason = useReason(REASON)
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
    const why = reason.read()
    if (why) settle(await intent.send('REJECT', { approvalId, reason: why }))
  }
  return (
    <>
      <IntentOutcome intent={intent} onSettled={settle} />
      {note && <p>{note}</p>}
      {rejecting ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void reject()
          }}
        >
          <ReasonField id={REASON} reason={reason} readOnly={intent.locked} label={t('reject.reason')} hint={t('reject.reason.hint')} autoFocus />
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
        {sending ? p('message.sending') : ''}
      </p>
    </>
  )
}
