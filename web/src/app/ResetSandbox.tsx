import { useState } from 'react'
import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'
import { say } from '@/lib/dock'
import { Button, ButtonRow } from '@/ui/Button'

/** Brings the first business day back, after a second look. Only the browser demo can do it. */
export function ResetSandbox({ onDone }: { onDone?: () => void }) {
  const t = useT(nav)
  const word = useT(common)
  const { reset } = useSession()
  const { cache } = useBank()
  const [asking, setAsking] = useState(false)
  if (!reset) return null
  const resetNow = async () => {
    await reset()
    // Every page reads the new books first and then says its own message, which would hide this one.
    await cache.refresh()
    setAsking(false)
    setTimeout(() => {
      onDone?.()
      say({ text: t('user.reset.done'), tone: 'ok' })
    })
  }
  return (
    <ButtonRow>
      {asking ? (
        <>
          <Button look="primary" onClick={() => void resetNow()}>
            {t('user.reset.confirm')}
          </Button>
          <Button autoFocus onClick={() => setAsking(false)}>{word('cancel')}</Button>
        </>
      ) : (
        <Button onClick={() => setAsking(true)}>{t('user.reset')}</Button>
      )}
    </ButtonRow>
  )
}
