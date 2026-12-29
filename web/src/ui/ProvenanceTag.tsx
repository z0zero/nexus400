import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { cx } from './cx'
import styles from './ProvenanceTag.module.css'

/** Says which engine produced a figure. PENDING is used until captured IBM i evidence exists. */
export function ProvenanceTag({ mode }: { mode: 'SIMULATION' | 'REFERENCE' | 'NATIVE' | 'PENDING' }) {
  const t = useT(common)
  return (
    <span className={cx(styles.tag, mode === 'PENDING' && styles.pending)} title={t(`mode.${mode}.long`)}>
      {t(`mode.${mode}`)}
    </span>
  )
}
