import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { Entries } from '../Entries'
import { Facts, type Fact } from '../Facts'
import { Section } from '../Sheet'
import type { PostingLine } from './lines'
import { useEntries } from './useEntries'
import styles from './Posting.module.css'

interface EffectSectionProps {
  note?: string
  /** What the checker needs to know besides the entries. */
  facts: readonly (Fact | false | undefined)[]
  lines: readonly PostingLine[]
  currency?: string
  children?: ReactNode
}

/** What a stored request posts once it is approved, for the page of the checker. */
export function EffectSection({ note, facts, lines, currency = 'IDR', children }: EffectSectionProps) {
  const t = useT(approvals)
  const toEntries = useEntries()
  return (
    <Section title={t('effect')} note={note} flush>
      <div className={styles.effectFacts}>
        <Facts layout="pairs" items={facts} />
      </div>
      {children}
      {lines.length > 0 && (
        <div className={styles.effectLines}>
          <Entries title={t('effect')} currency={currency} lines={toEntries(lines)} />
        </div>
      )}
    </Section>
  )
}
