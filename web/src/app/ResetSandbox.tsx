import { useState } from 'react'
import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'
import { server } from '@/i18n/server.id'
import { say } from '@/lib/dock'
import { Button, ButtonRow } from '@/ui/Button'

/** Brings the first business day back, after a second look. A server can refuse it or lose its answer, so a failure stays beside the button. */
export function ResetSandbox({ onDone }: { onDone?: () => void }) {
  const t = useT(nav)
  const word = useT(common)
  const s = useT(server)
  const { reset } = useSession()
  const { cache } = useBank()
  const [state, setState] = useState<'IDLE' | 'ASKING' | 'BUSY' | 'FAILED'>('IDLE')
  if (!reset) return null
  const resetNow = async () => {
    setState('BUSY')
    try {
      await reset()
    } catch {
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
      {state === 'FAILED' && <p role="alert">{s('reset.failed')}</p>}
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
