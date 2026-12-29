import { useState } from 'react'
import { session } from '@/i18n/session.id'
import { useT } from '@/i18n/core'
import type { Message } from '@/lib/dock'

/**
 * Operator error of a digits-only field: a wrong key locks the keyboard until Reset, and the field keeps what it had.
 * `take` filters typing, `reset` goes to the panel, and `error` replaces the message of the screen.
 */
export function useDigits() {
  const t = useT(session)
  const [locked, setLocked] = useState(false)
  return {
    take: (text: string, accept: (digits: string) => void) => {
      if (locked) return
      if (/\D/.test(text)) setLocked(true)
      else accept(text)
    },
    reset: locked ? () => setLocked(false) : undefined,
    error: locked ? ({ text: t('lock.digits'), tone: 'fail' } satisfies Message) : undefined,
  }
}
