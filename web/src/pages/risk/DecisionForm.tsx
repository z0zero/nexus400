import { useState } from 'react'
import type { IntentPhase } from '@/data/intent'
import { useBank } from '@/data/context'
import { useIntent } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { risk } from '@/i18n/risk.id'
import { say, usePrimaryAction } from '@/lib/dock'
import { FieldRow, TextInput } from '@/ui/Field'
import { IntentOutcome } from '@/ui/IntentOutcome'
import styles from './Risk.module.css'

const FORM = 'risk-decision'
const NOTE = 'risk-note'
const DECISIONS = ['CLEARED', 'ESCALATED'] as const
type Decision = (typeof DECISIONS)[number]

/** One decision per flag. The list and the detail change as soon as it is recorded. */
export function DecisionForm({ flagId }: { flagId: string }) {
  const t = useT(risk)
  const word = useT(common)
  const { cache } = useBank()
  const intent = useIntent()
  const [decision, setDecision] = useState<Decision>()
  const [note, setNote] = useState('')
  const [checked, setChecked] = useState(false)
  const missing = { decision: checked && !decision, note: checked && !note.trim() }

  const settle = (phase: IntentPhase) => {
    say(phase.at === 'UNKNOWN' ? { text: word('unknown.title'), tone: 'unknown' } : undefined)
    // Somebody else was faster. Their decision replaces this form.
    if (phase.at === 'REJECTED' && phase.error.symbol === 'RISK_FLAG_NOT_OPEN') void cache.refresh()
  }
  const submit = async () => {
    setChecked(true)
    if (!decision) document.getElementById(`${FORM}-CLEARED`)?.focus()
    else if (!note.trim()) document.getElementById(NOTE)?.focus()
    else settle(await intent.send('RISK_DISPOSITION', { flagId, disposition: decision, note: note.trim() }))
  }
  usePrimaryAction(intent.phase.at === 'UNKNOWN' ? undefined : { label: t('decision.record'), form: FORM, busy: intent.phase.at === 'SENDING' })
  return (
    <>
      <IntentOutcome intent={intent} onSettled={settle} />
      <form
        id={FORM}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset className={styles.choice} disabled={intent.locked} aria-describedby={missing.decision ? `${FORM}-problem` : undefined}>
          <legend>{t('decision.choose')}</legend>
          {DECISIONS.map((option) => (
            <label key={option} className={styles.option}>
              <input id={`${FORM}-${option}`} type="radio" name={FORM} value={option} checked={decision === option} onChange={() => setDecision(option)} />
              <strong>{t(`decision.${option}`)}</strong>
              <small>{t(`decision.${option}.hint`)}</small>
            </label>
          ))}
          {missing.decision && (
            <p id={`${FORM}-problem`} className={styles.problem}>
              {t('decision.choose.empty')}
            </p>
          )}
        </fieldset>
        <FieldRow id={NOTE} label={t('decision.note')} hint={t('decision.note.hint')} error={missing.note ? t('decision.note.empty') : undefined}>
          <TextInput id={NOTE} hinted invalid={missing.note} maxLength={140} readOnly={intent.locked} value={note} onChange={(event) => setNote(event.target.value)} />
        </FieldRow>
        <p>{t('decision.once')}</p>
      </form>
    </>
  )
}
