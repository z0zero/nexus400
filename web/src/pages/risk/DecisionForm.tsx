import { useState } from 'react'
import type { IntentPhase } from '@/data/intent'
import { useBank } from '@/data/context'
import type { IntentControls } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { risk } from '@/i18n/risk.id'
import { usePrimaryAction } from '@/lib/dock'
import { Choice } from '@/ui/Choice'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { ReasonField, useReason } from '@/ui/posting/ReasonField'
import { EnterButton } from '@/ui/posting/WorkPage'
import styles from './Risk.module.css'

const FORM = 'risk-decision'
const NOTE = 'risk-note'
const CHOICE = 'risk-choice'
const DECISIONS = ['CLEARED', 'ESCALATED'] as const
type Decision = (typeof DECISIONS)[number]

/** One decision per flag. The list and the detail change as soon as it is recorded. */
export function DecisionForm({ flagId, intent }: { flagId: string; intent: IntentControls }) {
  const t = useT(risk)
  const { cache } = useBank()
  const note = useReason(NOTE)
  const [decision, setDecision] = useState<Decision | ''>('')
  const [missing, setMissing] = useState(false)

  const settle = (phase: IntentPhase) => {
    // Somebody else was faster. Their decision replaces this form.
    if (phase.at === 'REJECTED' && phase.error.symbol === 'RISK_FLAG_NOT_OPEN') void cache.refresh()
  }
  const submit = async () => {
    setMissing(!decision)
    if (!decision) return document.getElementById(CHOICE)?.focus()
    const text = note.read()
    if (text) settle(await intent.send('RISK_DISPOSITION', { flagId, disposition: decision, note: text }))
  }
  /** Recorded, but the page still shows the flag as it was. */
  const done = intent.phase.at === 'DONE'
  usePrimaryAction(intent.phase.at === 'UNKNOWN' ? undefined : { label: t('decision.record'), form: FORM, busy: intent.phase.at === 'SENDING' || done })
  return (
    <>
      <IntentOutcome intent={intent} onSettled={settle} />
      {!intent.resumed && (
        <form
          id={FORM}
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Choice
            id={CHOICE}
            label={t('decision.choose')}
            readOnly={intent.locked || done}
            value={decision}
            error={missing ? t('decision.choose.empty') : undefined}
            onChange={(next) => {
              setDecision(next)
              setMissing(false)
            }}
            options={DECISIONS.map((option) => ({ value: option, label: t(`decision.${option}`), detail: t(`decision.${option}.hint`) }))}
          />
          <ReasonField id={NOTE} reason={note} readOnly={intent.locked || done} hint={t('decision.note.hint')} />
          <p>{t('decision.once')}</p>
          <EnterButton />
        </form>
      )}
    </>
  )
}
