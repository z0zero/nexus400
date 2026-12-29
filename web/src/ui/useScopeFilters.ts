import { BRANCHES, CURRENCIES } from '@/data/books'
import { useRead } from '@/data/query'
import { isIsoDate } from '@/lib/dates'
import { useQueryState } from '@/lib/router'

const known = <T extends string>(list: readonly T[], value: string | undefined): T | undefined => list.find((one) => one === value)

/**
 * Date, period, branch and currency of the books, as the address holds them. An address can be old or mistyped, so a value
 * the books cannot answer counts as not set. Otherwise the page would show today's figures under a date that does not exist.
 */
export function useScopeFilters() {
  const [raw, setFilters] = useQueryState()
  const { data: day } = useRead('system/business-day', {})
  const today = day?.businessDate ?? ''
  const dated = (value: string | undefined) => (value && isIsoDate(value) && (today === '' || value <= today) ? value : undefined)
  const to = dated(raw.to)
  const from = dated(raw.from)
  const filters: Readonly<Record<string, string | undefined>> = {
    ...raw,
    date: dated(raw.date),
    to,
    from: from && from <= (to ?? (today || from)) ? from : undefined,
    branch: known(BRANCHES, raw.branch),
    currency: known(CURRENCIES, raw.currency),
  }
  return { filters, setFilters, today }
}
