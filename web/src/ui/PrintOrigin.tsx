import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import styles from './PrintOrigin.module.css'

/** Paper has no status strip. This line, seen only in print, says which engine made the figures and who printed them. */
export function PrintOrigin() {
  const t = useT(common)
  const { mode, user } = useSession()
  return (
    <p className={styles.origin}>
      Nexus400. {t(`mode.${mode ?? 'PENDING'}`)}. {t(`mode.${mode ?? 'PENDING'}.long`)} {user && t('print.by', { name: user.name })}
    </p>
  )
}
