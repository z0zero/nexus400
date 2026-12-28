import { useId, type ReactNode } from 'react'
import type { CommandResult, Operation, PayloadOf } from '@/data/contract'
import type { IntentPhase } from '@/data/intent'
import type { IntentControls } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { navigate } from '@/lib/router'
import { Button, ButtonRow } from './Button'
import { cx } from './cx'
import { Dialog } from './Dialog'
import { IntentOutcome } from './IntentOutcome'
import styles from './ServiceDialog.module.css'

interface CommandDialogProps<O extends Operation> {
  title: string
  operation: O
  intent: IntentControls
  /** Checks the fields. Returns nothing when one of them needs attention, after moving the focus there. */
  payload: () => PayloadOf<O> | undefined
  /** Label of the button that sends. Without it the dialog explains why nothing can be sent. */
  submit?: string
  /** Read aloud while the request is on its way. */
  sending: string
  /** What happens, in one or two sentences. */
  intro: ReactNode
  /** Tables and equations that show the effect. They run to the edge of the dialog. */
  effect?: ReactNode
  /** Who decides and when it takes effect. The last thing read before sending. */
  note?: ReactNode
  /** The note says that a second person decides. */
  waits?: boolean
  size?: 'normal' | 'wide'
  onClose: () => void
  /** Runs when the bank has completed the command at once. A request that waits for approval opens its own page instead. */
  onDone?: (result: CommandResult) => void
  children?: ReactNode
}

/** One command in one dialog: what it does, its fields, its effect, then the button. The request key lives as long as the dialog. */
export function CommandDialog<O extends Operation>({ title, operation, intent, payload, submit, sending, intro, effect, note, waits, size, onClose, onDone, children }: CommandDialogProps<O>) {
  const word = useT(common)
  const form = useId()
  const busy = intent.phase.at === 'SENDING'
  const settle = (phase: IntentPhase) => {
    if (phase.at !== 'DONE') return
    if (phase.result.approvalId) navigate(`/approvals/${phase.result.approvalId}`)
    else {
      onClose()
      onDone?.(phase.result)
    }
  }
  const send = async () => {
    const ready = payload()
    if (ready) settle(await intent.send(operation, ready))
  }
  return (
    <Dialog
      title={title}
      onClose={onClose}
      locked={intent.locked}
      size={size}
      flush
      footer={
        <ButtonRow>
          {submit !== undefined && intent.phase.at !== 'UNKNOWN' && (
            <Button look="primary" type="submit" form={form} busy={busy}>
              {submit}
            </Button>
          )}
          {!intent.locked && <Button onClick={onClose}>{word(submit === undefined ? 'close' : 'cancel')}</Button>}
        </ButtonRow>
      }
    >
      <IntentOutcome intent={intent} onSettled={settle} />
      <form
        id={form}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (submit !== undefined && !intent.locked) void send()
        }}
      >
        <div className={styles.intro}>{intro}</div>
        {children}
      </form>
      {effect && <div className={styles.effect}>{effect}</div>}
      {note && <p className={cx(styles.note, waits && styles.waits)}>{note}</p>}
      <p className="visually-hidden" role="status">
        {busy ? sending : ''}
      </p>
    </Dialog>
  )
}
