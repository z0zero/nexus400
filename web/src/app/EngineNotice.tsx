import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { server as words } from '@/i18n/server.id'
import { Button } from '@/ui/Button'
import { Notice } from '@/ui/States'
import styles from './Shell.module.css'

/** Stands on every page while the native service is away, because an empty page alone would look like an empty bank. */
export function EngineNotice() {
  const t = useT(words)
  const { cache } = useBank()
  const { mode, server } = useSession()
  const service = server?.native
  const away = mode === 'NATIVE' && service !== undefined && service.state !== 'AVAILABLE'
  return (
    <div role="status" className={styles.storage}>
      {away && (
        <Notice tone="fail" title={t(`native.${service.state as 'UNREACHABLE'}`)} actions={<Button onClick={() => void cache.refresh()}>{t('engine.again')}</Button>}>
          <p>{t('native.body')}</p>
          {service.detail && (
            <p>
              {t('native.detail')} <span lang="en">{service.detail}</span>
            </p>
          )}
          <p>{t('native.pending')}</p>
        </Notice>
      )}
    </div>
  )
}
