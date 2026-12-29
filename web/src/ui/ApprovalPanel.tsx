import { useState } from 'react'
import type { ActingUser } from '@/data/client'
import type { IntentPhase } from '@/data/intent'
import type { IntentControls } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { ActAs } from './ActAs'
import { Button, ButtonRow } from './Button'
import { IntentOutcome } from './IntentOutcome'
import { ReasonField, useReason } from './posting/ReasonField'

interface ApprovalPanelProps {
  approvalId: string
  /** Belongs to the page, whose message line must not call a request pending while its outcome is open. */
  intent: IntentControls
  /** Why the current user cannot decide. */
  obstacle?: string
  /** What to know before deciding, beside the buttons. */
  note?: string
  /** Demo users who can, offered next to the obstacle. */
  deciders: readonly ActingUser[]
  /** False for a request that writes no journal, so that the button promises none. */
  posts?: boolean
  /** The books could not be read after the last answer. */
  unread?: boolean
  onDecided?: (phase: IntentPhase) => void
}

const REASON = 'rejection-reason'

/** Approve or reject with one request key per decision. The maker sees who can decide instead of dead buttons. */
export function ApprovalPanel({ approvalId, intent, obstacle, note, deciders, posts = true, unread = false, onDecided }: ApprovalPanelProps) {
  const t = useT(approvals)
  const word = useT(common)
  const p = useT(posting)
  const [rejecting, setRejecting] = useState(false)
  const reason = useReason(REASON)
  const sending = intent.phase.at === 'SENDING'
  /** Decided, but the page still shows the request as it was. */
  const done = intent.phase.at === 'DONE'
  const busy = sending || done
  const settle = (phase: IntentPhase) => {
    // Somebody else was faster. The request is decided all the same, and the page shows by whom.
    if (phase.at === 'DONE' || (phase.at === 'REJECTED' && phase.error.symbol === 'APPROVAL_NOT_PENDING')) onDecided?.(phase)
  }

  if (obstacle) {
    return (
      <>
        <p>{obstacle}</p>
        <ActAs users={deciders} />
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
          <ReasonField id={REASON} reason={reason} readOnly={intent.locked || done} label={t('reject.reason')} hint={t('reject.reason.hint')} autoFocus />
          <ButtonRow>
            <Button type="submit" look="primary" busy={busy}>
              {t('reject.send')}
            </Button>
            {!intent.locked && !done && <Button onClick={() => setRejecting(false)}>{word('cancel')}</Button>}
          </ButtonRow>
        </form>
      ) : (
        intent.phase.at !== 'UNKNOWN' && (
          <ButtonRow>
            <Button look="primary" busy={busy} onClick={() => void intent.send('APPROVE', { approvalId }).then(settle)}>
              {t(posts ? 'approve' : 'approve.change')}
            </Button>
            <Button aria-disabled={busy || undefined} onClick={() => !busy && setRejecting(true)}>
              {t('reject')}
            </Button>
          </ButtonRow>
        )
      )}
      <p className="visually-hidden" role="status">
        {sending ? p('message.sending') : done ? p(unread ? 'message.unread' : 'message.answered') : ''}
      </p>
    </>
  )
}
