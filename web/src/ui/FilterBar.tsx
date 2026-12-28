import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { NARROW, useMedia } from '@/lib/useMedia'
import { Button } from './Button'
import { Select } from './Field'
import styles from './FilterBar.module.css'

/** One row of filters above a table. On a small screen it folds away, so the rows come first. */
export function FilterBar({ active, onClear, children }: { active: number; onClear: () => void; children: ReactNode }) {
  const t = useT(common)
  const narrow = useMedia(NARROW)
  const bar = (
    <div className={styles.bar} role="group" aria-label={t('filters')} data-print="hide">
      {children}
      {active > 0 && <Button onClick={onClear}>{t('filters.clear')}</Button>}
    </div>
  )
  return narrow ? (
    <details className={styles.details} data-print="hide">
      <summary>{active > 0 ? `${t('filters')} (${active})` : t('filters')}</summary>
      {bar}
    </details>
  ) : (
    bar
  )
}

export function Filter({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className={styles.filter}>
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  )
}

interface SelectFilterProps {
  id: string
  label: string
  /** Text of the choice that filters nothing. */
  all: string
  value: string | undefined
  options: readonly { value: string; label: string }[]
  onChange: (value: string | undefined) => void
}

export function SelectFilter({ id, label, all, value, options, onChange }: SelectFilterProps) {
  return (
    <Filter id={id} label={label}>
      <Select id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value || undefined)}>
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </Filter>
  )
}
