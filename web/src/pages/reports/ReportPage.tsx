import type { ReactNode } from 'react'
import { rolesWith } from '@/data/catalog'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { reports } from '@/i18n/reports.id'
import { useNames } from '@/i18n/useNames'
import { useRoleList } from '@/i18n/useRoleList'
import type { CsvRow } from '@/lib/csv'
import { formatDate } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { ExportActions } from '@/ui/ExportActions'
import { FilterBar } from '@/ui/FilterBar'
import { PrintOrigin } from '@/ui/PrintOrigin'
import { BranchFilter, DateFilter } from '@/ui/ScopeFilter'
import { Page, Sheet } from '@/ui/Sheet'
import { codeOf, type ReportInfo } from './catalog'
import styles from './Reports.module.css'

/** The date and branch of a report live in its address, so a report can be sent to a colleague. */
export function useScope() {
  const [filters, setFilters] = useQueryState()
  const { data: day } = useRead('system/business-day', {})
  const today = day?.businessDate ?? ''
  return { filters, setFilters, today, branch: filters.branch, date: filters.date ?? today }
}

/** The scope in words. It also stands on paper, where the filters are not printed. */
export function useScopeText(): (scope: { from?: string; to: string; branch?: string }) => string {
  const t = useT(reports)
  const name = useNames()
  const language = useLanguage()
  return ({ from, to, branch }) => {
    const where = branch ? name('branch', branch) : t('scope.all')
    return from ? t('scope.period', { from: formatDate(from, language), to: formatDate(to, language), branch: where }) : t('scope', { date: formatDate(to, language), branch: where })
  }
}

interface ReportPageProps {
  id: ReportInfo['id']
  scope: string
  busy: boolean
  /** File name and rows once the report is there. */
  file?: { name: readonly (string | undefined)[]; rows: () => readonly CsvRow[] | Promise<readonly CsvRow[]> }
  filters?: ReactNode
  children: ReactNode
}

export function ReportPage({ id, scope, busy, file, filters, children }: ReportPageProps) {
  const t = useT(reports)
  return (
    <Page title={t(id)} code={codeOf(id)} sub={scope} tools={file && <ExportActions name={file.name.filter(Boolean).join('-')} rows={file.rows} />}>
      <Sheet busy={busy}>
        {filters && <div data-print="hide">{filters}</div>}
        {children}
      </Sheet>
      <PrintOrigin />
    </Page>
  )
}

/** Date and branch, the filters most reports have. */
export function DateBranchFilters({ id, dated = true }: { id: string; dated?: boolean }) {
  const word = useT(common)
  const { filters, setFilters, today, branch, date } = useScope()
  return (
    <FilterBar active={[dated && filters.date, branch].filter(Boolean).length} onClear={() => setFilters({ date: undefined, branch: undefined, page: undefined })}>
      {dated && <DateFilter id={`${id}-date`} label={word('scope.date')} value={date} max={today} onChange={(next) => setFilters({ date: next === today ? undefined : next, page: undefined })} />}
      <BranchFilter id={`${id}-branch`} value={branch} onChange={(next) => setFilters({ branch: next, page: undefined })} />
    </FilterBar>
  )
}

/** Says why the figures are not links, to the roles for whom they are not. */
export function LinesNote() {
  const t = useT(reports)
  const { can } = useSession()
  const list = useRoleList()
  return can('gl:read') ? null : <p className={styles.help}>{t('lines.closed', { roles: list(rolesWith('gl:read')) })}</p>
}
