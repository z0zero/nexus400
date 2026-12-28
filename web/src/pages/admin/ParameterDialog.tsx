import { useState } from 'react'
import type { Parameter } from '@/data/parameters'
import { useRecordIntent } from '@/data/useIntent'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { Facts } from '@/ui/Facts'
import { FieldRow, TextInput } from '@/ui/Field'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { ReasonField, useReason } from '@/ui/posting/ReasonField'
import styles from './Admin.module.css'
import { useParameterWords } from './useParameterWords'
import { parseValue, type ValueProblem } from './values'

const VALUE = 'parameter-value'
const REASON = 'parameter-reason'

export function ParameterDialog({ parameter, onClose }: { parameter: Parameter; onClose: () => void }) {
  const t = useT(admin)
  const words = useParameterWords()
  const intent = useRecordIntent('PARAMETER_UPDATE', parameter.key)
  const reason = useReason(REASON)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<ValueProblem>()
  const { key, type, value, min, max } = parameter
  const range = { min: min ?? 0, max: max ?? '' }
  const parsed = parseValue(parameter, text)

  const problemText = (found: ValueProblem): string => {
    if (found === 'EMPTY' || found === 'SAME') return t(`problem.${found}`)
    if (found === 'SCALE') return t(type === 'RATE' ? 'problem.SCALE.RATE' : 'problem.SCALE.MONEY_IDR')
    return t(`problem.${found}.${type}`, range)
  }
  return (
    <CommandDialog
      title={t('dialog.title')}
      operation="PARAMETER_UPDATE"
      intent={intent}
      submit={t('dialog.title')}
      intro={
        <>
          <Facts
            layout="pairs"
            items={[
              { label: t('col.parameter'), value: <strong>{words.name(key)}</strong> },
              { label: t('dialog.now'), value: words.value(key, type, value) },
              { label: t('dialog.allowed'), value: words.allowed(parameter) },
            ]}
          />
          <p>{words.effect(parameter)}</p>
        </>
      }
      effect={
        <p className={parsed.ok ? styles.becomes : 'help'} role="status">
          {parsed.ok ? t('dialog.becomes', { from: words.value(key, type, value), to: words.value(key, type, parsed.value) }) : t('dialog.waiting')}
        </p>
      }
      note={t('dialog.note')}
      payload={() => {
        if (!parsed.ok) {
          setProblem(parsed.problem)
          document.getElementById(VALUE)?.focus()
          return undefined
        }
        const why = reason.read()
        return why ? { key, value: parsed.value, reason: why } : undefined
      }}
      onClose={onClose}
    >
      <FieldRow id={VALUE} label={t('dialog.value')} hint={t(`dialog.value.${type}`, range)} error={problem && problemText(problem)}>
        <TextInput
          id={VALUE}
          hinted
          invalid={problem !== undefined}
          numeric
          inputMode="decimal"
          maxLength={24}
          readOnly={intent.locked}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setProblem(undefined)
          }}
        />
      </FieldRow>
      <ReasonField id={REASON} reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}
