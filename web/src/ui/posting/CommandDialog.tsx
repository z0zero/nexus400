import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from 'react'
import { useBank } from '@/data/context'
import type { CommandResult, Operation, PayloadOf } from '@/data/contract'
import type { IntentPhase } from '@/data/intent'
import type { IntentControls } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import type { Decimal } from '@/lib/money'
import { Button, ButtonRow } from '../Button'
import { Dialog } from '../Dialog'
import { IntentOutcome } from '../IntentOutcome'
import { PolicyNote } from './EffectBlock'
import styles from './Posting.module.css'
import { usePolicy } from './usePolicy'
import { openApproval } from './useWork'

interface CommandDialogProps<O extends Operation> {
  title: string
  operation: O
  /** Kept outside, because the fields lock with it. */
  intent: IntentControls
  /** Checks the fields. Returns nothing when one of them needs attention, after moving the focus there. */
  payload: () => PayloadOf<O> | undefined | Promise<PayloadOf<O> | undefined>
  /** Word on the button when the command takes effect at once. Without it the dialog explains why nothing can be sent. */
  submit?: string
  /** What happens, in one or two sentences. */
  intro?: ReactNode
  /** Tables and equations that show the effect. They run to the edge of the dialog. */
  effect?: ReactNode
  /** What else to know before sending. Who has to approve is added by the dialog. */
  note?: ReactNode
  /** Decides whether the person on the screen may post alone, where the catalogue sets a limit. */
  amount?: Decimal
  size?: 'normal' | 'wide'
  onClose: () => void
  /** Runs when the bank has completed the command at once. A request that waits for approval opens its own page instead. */
  onPosted?: (result: CommandResult, sent: PayloadOf<O>) => void
  /** Replaces the usual words for the outcome, where a page can do more than explain a refusal. */
  outcome?: ReactNode
  /** Runs after every answer, a refusal included. */
  onAnswer?: (phase: IntentPhase) => void
  children?: ReactNode
}

/** One command in one dialog: what it does, its fields, its effect, who decides, then the button. */
export function CommandDialog<O extends Operation>({ title, operation, intent, payload, submit, intro, effect, note, amount, size, onClose, onPosted, outcome, onAnswer, children }: CommandDialogProps<O>) {
  const t = useT(posting)
  const word = useT(common)
  const form = useId()
  const policy = usePolicy(operation, amount)
  const { cache } = useBank()
  const [checking, setChecking] = useState(false)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => void (gone.current = true)
  }, [])
  const sending = intent.phase.at === 'SENDING'
  const unknown = intent.phase.at === 'UNKNOWN'
  /**
   * The bank has done it. The pages are read again before the dialog closes. Until then they show the old figures, and whoever got
   * away would find the work undone and do it a second time.
   */
  const done = intent.phase.at === 'DONE'
  const held = intent.locked || done

  const settled = useRef(false)
  const settle = (phase: IntentPhase, sent: PayloadOf<O>) => {
    if (settled.current) return
    onAnswer?.(phase)
    if (phase.at !== 'DONE') return
    settled.current = true
    const { status, approvalId } = phase.result
    if (status === 'PENDING_APPROVAL' && approvalId) return openApproval(approvalId)
    onClose()
    onPosted?.(phase.result, sent)
  }
  // The answer goes to the dialog that sent the request or asked for its result. One that was opened while the outcome was open has to
  // see to its own end. While a session is over the page is hidden, so the end waits until it is shown again.
  const adopted = useRef(intent.locked)
  const adopt = useEffectEvent(async () => {
    await cache.refresh()
    if (gone.current) return
    adopted.current = false
    settle(intent.phase, intent.sent?.payload as PayloadOf<O>)
  })
  useEffect(() => {
    if (!adopted.current || intent.locked) return
    if (done) void adopt()
    else adopted.current = false
  }, [intent.locked, done])
  const send = async () => {
    if (submit === undefined || checking || held) return
    setChecking(true)
    try {
      const ready = await payload()
      // The figures are read again first. Whoever closes the dialog meanwhile has sent nothing.
      if (ready && !gone.current) settle(await intent.send(operation, ready), ready)
    } finally {
      setChecking(false)
    }
  }
  return (
    <Dialog
      title={title}
      onClose={onClose}
      locked={held}
      size={size}
      flush
      footer={
        !unknown && (
          <ButtonRow>
            {submit !== undefined && (
              <Button look="primary" type="submit" form={form} busy={sending || checking || done}>
                {policy.needsApproval ? t('submit') : submit}
              </Button>
            )}
            {!held && <Button onClick={onClose}>{word(submit === undefined ? 'close' : 'cancel')}</Button>}
          </ButtonRow>
        )
      }
    >
      {outcome === undefined ? <IntentOutcome intent={intent} onSettled={(phase) => settle(phase, intent.sent?.payload as PayloadOf<O>)} /> : outcome}
      <form
        id={form}
        className={styles.command}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        {intro && <div className={styles.intro}>{intro}</div>}
        {intent.resumed ? <p>{t('resumed')}</p> : children}
      </form>
      {effect && !intent.resumed && <div className={styles.effect}>{effect}</div>}
      {submit !== undefined && !intent.resumed && (
        <div className={styles.lastWord}>
          <PolicyNote policy={policy} note={note} />
        </div>
      )}
      <p className="visually-hidden" role="status">
        {sending ? t('message.sending') : done ? t('message.answered') : ''}
      </p>
    </Dialog>
  )
}
