import { useState } from 'react'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { FieldRow, TextInput } from '../Field'

/** Longest reason or description the contract takes, in characters. */
export const MAX_REASON = 140
export const lengthOf = (text: string): number => [...text.trim()].length

export interface Reason {
  text: string
  problem: 'empty' | 'long' | undefined
  type: (text: string) => void
  /** The trimmed reason. One that cannot be sent marks the field, moves the focus there and returns nothing. */
  read: () => string | undefined
}

export function useReason(id: string): Reason {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<Reason['problem']>()
  return {
    text,
    problem,
    type: (next) => {
      setText(next)
      setProblem(undefined)
    },
    read: () => {
      const reason = text.trim()
      const found = reason === '' ? 'empty' : lengthOf(reason) > MAX_REASON ? 'long' : undefined
      if (!found) return reason
      setProblem(found)
      document.getElementById(id)?.focus()
      return undefined
    },
  }
}

interface ReasonFieldProps {
  id: string
  reason: Reason
  readOnly: boolean
  label?: string
  /** Who reads it. */
  hint?: string
  /** For a field that appears on demand. */
  autoFocus?: boolean
}

/** Every command that changes something without moving money asks why, because the next reader sees nothing else about it. */
export function ReasonField({ id, reason, readOnly, label, hint, autoFocus }: ReasonFieldProps) {
  const t = useT(posting)
  return (
    <FieldRow id={id} label={label ?? t('reason')} hint={`${hint ?? t('reason.hint')} ${t('reason.left', { left: Math.max(MAX_REASON - lengthOf(reason.text), 0) })}`} error={reason.problem && t(`reason.${reason.problem}`)}>
      <TextInput id={id} hinted autoFocus={autoFocus} invalid={reason.problem !== undefined} readOnly={readOnly} value={reason.text} onChange={(event) => reason.type(event.target.value)} />
    </FieldRow>
  )
}
