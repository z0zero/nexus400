import { useState } from 'react'
import type { IntentPhase } from '@/data/intent'
import type { Parameter } from '@/data/parameters'
import { useIntent } from '@/data/useIntent'
import { admin } from '@/i18n/admin.id'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { navigate } from '@/lib/router'
import { Button, ButtonRow } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { FieldRow, TextInput } from '@/ui/Field'
import { IntentOutcome } from '@/ui/IntentOutcome'
import styles from './Admin.module.css'
import { useParameterWords } from './useParameterWords'
import { parseValue, type ValueProblem } from './values'

const FORM = 'parameter-form'
const VALUE = 'parameter-value'
const REASON = 'parameter-reason'

export function ParameterDialog({ parameter, onClose }: { parameter: Parameter; onClose: () => void }) {
  const t = useT(admin)
  const word = useT(common)
  const words = useParameterWords()
  const intent = useIntent()
  const [text, setText] = useState('')
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const { key, type, value, min, max } = parameter
  const range = { min: min ?? 0, max: max ?? '' }
  const parsed = parseValue(parameter, text)
  const missingReason = checked && !reason.trim()
  const sending = intent.phase.at === 'SENDING'

  const problemText = (problem: ValueProblem): string => {
    if (problem === 'EMPTY' || problem === 'SAME') return t(`problem.${problem}`)
    if (problem === 'SCALE') return t(type === 'RATE' ? 'problem.SCALE.RATE' : 'problem.SCALE.MONEY_IDR')
    return t(`problem.${problem}.${type}`, range)
  }
  const settle = (phase: IntentPhase) => {
    if (phase.at === 'DONE' && phase.result.approvalId) navigate(`/approvals/${phase.result.approvalId}`)
  }
  const submit = async () => {
    setChecked(true)
    if (!parsed.ok) document.getElementById(VALUE)?.focus()
    else if (!reason.trim()) document.getElementById(REASON)?.focus()
    else settle(await intent.send('PARAMETER_UPDATE', { key, value: parsed.value, reason: reason.trim() }))
  }
  return (
    <Dialog
      title={t('dialog.title')}
      onClose={onClose}
      locked={intent.locked}
      flush
      footer={
        <ButtonRow>
          {intent.phase.at !== 'UNKNOWN' && (
            <Button look="primary" type="submit" form={FORM} busy={sending}>
              {t('dialog.send')}
            </Button>
          )}
          {!intent.locked && <Button onClick={onClose}>{word('cancel')}</Button>}
        </ButtonRow>
      }
    >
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
        <Facts
          layout="pairs"
          items={[
            { label: t('col.parameter'), value: <strong>{words.name(key)}</strong> },
            { label: t('dialog.now'), value: words.value(key, type, value) },
            { label: t('dialog.allowed'), value: words.allowed(parameter) },
          ]}
        />
        <p>{words.effect(parameter)}</p>
        <FieldRow id={VALUE} label={t('dialog.value')} hint={t(`dialog.value.${type}`, range)} error={checked && !parsed.ok ? problemText(parsed.problem) : undefined}>
          <TextInput id={VALUE} hinted invalid={checked && !parsed.ok} numeric inputMode="decimal" maxLength={24} readOnly={intent.locked} value={text} onChange={(event) => setText(event.target.value)} />
        </FieldRow>
        <FieldRow id={REASON} label={t('dialog.reason')} hint={t('dialog.reason.hint')} error={missingReason ? t('dialog.reason.empty') : undefined}>
          <TextInput id={REASON} hinted invalid={missingReason} maxLength={140} readOnly={intent.locked} value={reason} onChange={(event) => setReason(event.target.value)} />
        </FieldRow>
        {parsed.ok && (
          <p className={styles.becomes} role="status">
            {t('dialog.becomes', { from: words.value(key, type, value), to: words.value(key, type, parsed.value) })}
          </p>
        )}
        <p>{t('dialog.approval')}</p>
      </form>
      <p className="visually-hidden" role="status">
        {sending ? t('dialog.sending') : ''}
      </p>
    </Dialog>
  )
}
