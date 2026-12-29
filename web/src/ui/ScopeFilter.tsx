import { useEffect, useRef } from 'react'
import { BRANCHES, CURRENCIES, CUSTOMER_BRANCHES } from '@/data/books'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import { isIsoDate } from '@/lib/dates'
import { say } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { TextInput } from './Field'
import { Filter, SelectFilter } from './FilterBar'

/** While a year is typed, the browser reports 0002, 0020 and 0202. */
const FIRST_DATE = '1000-01-01'

interface DateFilterProps {
  id: string
  label: string
  value: string
  min?: string
  max?: string
  onChange: (date: string | undefined) => void
}

/**
 * A date is typed part by part, so the field stays as it is while it has the focus and the page follows each complete date
 * within the limits. On leaving the field, a date the page could not take gives way to the one it shows, and the message
 * line says so.
 */
export function DateFilter({ id, label, value, min, max, onChange }: DateFilterProps) {
  const t = useT(common)
  const language = useLanguage()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (field.current && field.current.value !== value) field.current.value = value
  }, [value])
  const allowed = (date: string) => isIsoDate(date) && (!min || date >= min) && (!max || date <= max)
  const settle = (input: HTMLInputElement) => {
    const typed = input.value
    if (typed === value) return
    input.value = value
    if (typed === '') onChange(undefined)
    else if (max) say({ text: t(min ? 'scope.date.between' : 'scope.date.until', { from: formatDate(min ?? '', language), to: formatDate(max, language), shown: formatDate(value, language) }), tone: 'fail' })
  }
  return (
    <Filter id={id} label={label}>
      <TextInput
        ref={field}
        id={id}
        type="date"
        min={min}
        max={max}
        defaultValue={value}
        onChange={({ target }) => {
          if (allowed(target.value) && target.value >= FIRST_DATE) onChange(target.value)
        }}
        onBlur={({ target }) => settle(target)}
        onKeyDown={({ key, currentTarget }) => {
          if (key === 'Enter') settle(currentTarget)
        }}
      />
    </Filter>
  )
}

interface BranchFilterProps {
  id: string
  /** For lists of customers and accounts, which the head office does not have. */
  customers?: boolean
  value: string | undefined
  onChange: (branch: string | undefined) => void
}

export function BranchFilter({ id, customers, value, onChange }: BranchFilterProps) {
  const t = useT(common)
  const name = useNames()
  return <SelectFilter id={id} label={t('scope.branch')} all={t('scope.branch.all')} value={value} options={(customers ? CUSTOMER_BRANCHES : BRANCHES).map((code) => ({ value: code, label: `${name('branch', code)} ${code}` }))} onChange={onChange} />
}

/** A figure of one account always has one currency, so rupiah stands where another filter would say all. */
export function CurrencyFilter({ id, value, onChange }: { id: string; value: string; onChange: (currency: string | undefined) => void }) {
  const t = useT(common)
  const [base, ...others] = CURRENCIES
  return <SelectFilter id={id} label={t('scope.currency')} all={base} value={value === base ? undefined : value} options={others.map((code) => ({ value: code, label: code }))} onChange={onChange} />
}
