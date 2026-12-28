import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import type { StorageState } from '@/data/client'
import { useBank } from '@/data/context'
import { createStore, useStore } from '@/lib/store'
import { Button } from '@/ui/Button'
import { Notice } from '@/ui/States'
import styles from './Shell.module.css'

const ALWAYS_SAVED = createStore<StorageState>('SAVED')

/** The simulation lives in this tab. A failed save must be visible, because the page itself looks fine until the reload. */
export function StorageNotice({ onSettings }: { onSettings: () => void }) {
  const t = useT(nav)
  const { client } = useBank()
  const state = useStore(client.demo?.storage ?? ALWAYS_SAVED)
  return (
    <div role="status" className={styles.storage}>
      {state !== 'SAVED' && (
        <Notice tone={state === 'FAILED' ? 'fail' : 'wait'} title={t(`storage.${state}`)} actions={<Button onClick={onSettings}>{t('storage.open')}</Button>}>
          <p>{t(`storage.${state}.body`)}</p>
        </Notice>
      )}
    </div>
  )
}
