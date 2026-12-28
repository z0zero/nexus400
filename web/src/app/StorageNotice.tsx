import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'
import type { StorageState } from '@/data/client'
import { useBank } from '@/data/context'
import { expectHeading } from '@/lib/arrival'
import { createStore, useStore } from '@/lib/store'
import { Button } from '@/ui/Button'
import { Notice } from '@/ui/States'
import styles from './Shell.module.css'

const ALWAYS_SAVED = createStore<StorageState>('SAVED')
const NEVER_DROPPED = createStore(false)

/** The simulation lives in this tab. A failed save must be visible, because the page itself looks fine until the reload. */
export function StorageNotice({ onSettings }: { onSettings: () => void }) {
  const t = useT(nav)
  const word = useT(common)
  const { client } = useBank()
  const state = useStore(client.demo?.storage ?? ALWAYS_SAVED)
  const dropped = client.demo?.dropped ?? NEVER_DROPPED
  const isDropped = useStore(dropped)
  // Only a reset frees storage, and it cannot free what the browser never gave.
  const helps = state !== 'BLOCKED'
  const dismiss = () => {
    dropped.set(false)
    expectHeading()
  }
  return (
    <div role="status" className={styles.storage}>
      {isDropped && (
        <Notice tone="wait" title={t('storage.dropped')} actions={<Button onClick={dismiss}>{word('close')}</Button>}>
          <p>{t('storage.dropped.body')}</p>
        </Notice>
      )}
      {state !== 'SAVED' && (
        <Notice tone={state === 'FAILED' ? 'fail' : 'wait'} title={t(`storage.${state}`)} actions={helps && <Button onClick={onSettings}>{t('storage.open')}</Button>}>
          <p>{t(`storage.${state}.body`)}</p>
        </Notice>
      )}
    </div>
  )
}
