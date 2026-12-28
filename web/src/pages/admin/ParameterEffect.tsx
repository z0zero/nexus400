import type { ApprovalDetail } from '@/data/contract'
import { useParameters } from '@/data/parameters'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { Facts } from '@/ui/Facts'
import { Section } from '@/ui/Sheet'
import styles from './Admin.module.css'
import { useParameterWords } from './useParameterWords'

/** For the administrator who decides: the value in force beside the one asked for. */
export function ParameterEffect({ approval }: { approval: ApprovalDetail }) {
  const t = useT(admin)
  const words = useParameterWords()
  const [key, value] = [String(approval.payload.key), String(approval.payload.value)]
  const parameter = useParameters()?.get(key)
  if (!parameter) return null
  const open = approval.status === 'PENDING'
  return (
    <Section title={t('effect')} note={key}>
      <Facts
        items={[
          { label: t('col.parameter'), value: words.name(key) },
          { label: t('dialog.now'), value: words.value(key, parameter.type, parameter.value) },
          { label: t('dialog.value'), value: <strong>{words.value(key, parameter.type, value)}</strong> },
          { label: t('col.effect'), value: words.effect(parameter), wide: true },
        ]}
      />
      {open && <p className={styles.note}>{t(parameter.value === value ? 'effect.none' : 'effect.later')}</p>}
    </Section>
  )
}
