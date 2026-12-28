import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { Facts, type Fact } from '../Facts'
import { Section } from '../Sheet'
import type { PostingLine } from './lines'
import styles from './Posting.module.css'
import { PreviewEntries } from './PreviewEntries'

interface EffectSectionProps {
  note?: ReactNode
  /** What the checker needs to know besides the entries. */
  facts?: readonly (Fact | false | undefined)[]
  lines?: readonly PostingLine[]
  children?: ReactNode
}

/** What a stored request does once it is approved, for the page of the checker. */
export function EffectSection({ note, facts = [], lines = [], children }: EffectSectionProps) {
  const t = useT(approvals)
  return (
    <Section title={t('change')} note={note} flush>
      {facts.length > 0 && (
        <div className={styles.effectFacts}>
          <Facts layout="pairs" items={facts} />
        </div>
      )}
      {children}
      {lines.length > 0 && (
        <div className={facts.length > 0 || children ? styles.effectLines : undefined}>
          <PreviewEntries title={t('effect')} lines={lines} />
        </div>
      )}
    </Section>
  )
}
