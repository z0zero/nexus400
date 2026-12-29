import { useState } from 'react'
import { ClientFailure } from '@/data/client'
import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import { nav } from '@/i18n/nav.id'
import { server } from '@/i18n/server.id'
import { say } from '@/lib/dock'
import { Button, ButtonRow } from '@/ui/Button'

/** These say that something broke, not that the old books are still there: the reset can have ended before its answer was lost. */
const UNSURE: readonly string[] = ['INTERNAL_ERROR', 'OUTCOME_UNKNOWN']

/** Brings the first business day back, after a second look. A server can refuse it or lose its answer, so a failure stays beside the button. */
export function ResetSandbox({ onDone }: { onDone?: () => void }) {
  const t = useT(nav)
  const word = useT(common)
  const s = useT(server)
  const text = useText()
  const { reset } = useSession()
  const { cache } = useBank()
  const [state, setState] = useState<'IDLE' | 'ASKING' | 'BUSY' | 'FAILED'>('IDLE')
  /** The server refused and said why. Without it nobody knows whether the reset has run. */
  const [refusal, setRefusal] = useState<string>()
  if (!reset) return null
  const resetNow = async () => {
    setState('BUSY')
    try {
      await reset()
    } catch (error) {
      setRefusal(error instanceof ClientFailure && error.symbol && !UNSURE.includes(error.symbol) ? error.symbol : undefined)
      setState('FAILED')
      return
    }
    // Every page reads the new books first and then says its own message, which would hide this one.
    await cache.refresh()
    setState('IDLE')
    setTimeout(() => {
      onDone?.()
      say({ text: t('user.reset.done'), tone: 'ok' })
    })
  }
  return (
    <>
      {state === 'FAILED' && (
        <p role="alert">
          {refusal === 'CONCURRENCY_EXHAUSTED' ? s('reset.busy') : refusal ? text(errorText(refusal)) : s('reset.failed')} {refusal && <span className="mono">{errorEntry(refusal).code}</span>}
        </p>
      )}
      <ButtonRow>
        {state === 'IDLE' ? (
          <Button onClick={() => setState('ASKING')}>{t('user.reset')}</Button>
        ) : (
          <>
            <Button look="primary" busy={state === 'BUSY'} onClick={() => void resetNow()}>
              {t('user.reset.confirm')}
            </Button>
            <Button autoFocus onClick={() => setState('IDLE')}>
              {word('cancel')}
            </Button>
          </>
        )}
      </ButtonRow>
    </>
  )
}
