import { BRANCHES, CURRENCIES } from '@/data/books'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import { isIsoDate } from '@/lib/dates'
import { TextInput } from './Field'
import { Filter, SelectFilter } from './FilterBar'

interface DateFilterProps {
  id: string
  label: string
  value: string
  min?: string
  max?: string
  onChange: (date: string | undefined) => void
}

/** Changes the page only once the date is complete, because a date is typed part by part. */
export function DateFilter({ id, label, value, min, max, onChange }: DateFilterProps) {
  return (
    <Filter id={id} label={label}>
      <TextInput
        key={value}
        id={id}
        type="date"
        min={min}
        max={max}
        defaultValue={value}
        onChange={({ target }) => {
          if (target.value === '') onChange(undefined)
          else if (isIsoDate(target.value) && (!min || target.value >= min) && (!max || target.value <= max)) onChange(target.value)
        }}
      />
    </Filter>
  )
}

export function BranchFilter({ id, value, onChange }: { id: string; value: string | undefined; onChange: (branch: string | undefined) => void }) {
  const t = useT(common)
  const name = useNames()
  return <SelectFilter id={id} label={t('scope.branch')} all={t('scope.branch.all')} value={value} options={BRANCHES.map((code) => ({ value: code, label: `${name('branch', code)} ${code}` }))} onChange={onChange} />
}

/** A figure of one account always has one currency, so rupiah stands where another filter would say all. */
export function CurrencyFilter({ id, value, onChange }: { id: string; value: string; onChange: (currency: string | undefined) => void }) {
  const t = useT(common)
  const [base, ...others] = CURRENCIES
  return <SelectFilter id={id} label={t('scope.currency')} all={base} value={value === base ? undefined : value} options={others.map((code) => ({ value: code, label: code }))} onChange={onChange} />
}
