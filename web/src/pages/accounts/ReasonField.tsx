import { useState } from 'react'
import { accounts } from '@/i18n/accounts.id'
import { useT } from '@/i18n/core'
import { FieldRow, TextInput } from '@/ui/Field'

export interface Reason {
  text: string
  missing: boolean
  type: (text: string) => void
  /** The trimmed reason. Without one it marks the field, moves the focus there and returns nothing. */
  read: () => string | undefined
}

export function useReason(id: string): Reason {
  const [text, setText] = useState('')
  const [missing, setMissing] = useState(false)
  return {
    text,
    missing,
    type: (next) => {
      setText(next)
      setMissing(false)
    },
    read: () => {
      const reason = text.trim()
      if (reason) return reason
      setMissing(true)
      document.getElementById(id)?.focus()
      return undefined
    },
  }
}

/** Every service that needs a decision asks for a reason, because the approver sees nothing else about the customer's wish. */
export function ReasonField({ id, reason, readOnly }: { id: string; reason: Reason; readOnly: boolean }) {
  const t = useT(accounts)
  return (
    <FieldRow id={id} label={t('reason')} hint={t('reason.hint')} error={reason.missing ? t('reason.empty') : undefined}>
      <TextInput id={id} hinted invalid={reason.missing} maxLength={140} readOnly={readOnly} value={reason.text} onChange={(event) => reason.type(event.target.value)} />
    </FieldRow>
  )
}
