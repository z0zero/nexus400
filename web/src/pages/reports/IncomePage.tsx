import { byCurrency, yearStart } from '@/data/books'
import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { reports } from '@/i18n/reports.id'
import { useNames } from '@/i18n/useNames'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage } from '@/lib/dock'
import { formatMoneyWithSymbol } from '@/lib/money'
import { FilterBar } from '@/ui/FilterBar'
import { BranchFilter, DateFilter } from '@/ui/ScopeFilter'
import { Section } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Account } from './Account'
import { LinesNote, ReportPage, useScope, useScopeText } from './ReportPage'
import styles from './Reports.module.css'

export default function IncomePage() {
  const t = useT(reports)
  const word = useT(common)
  const name = useNames()
  const scopeText = useScopeText()
  const { filters, setFilters, today, branch } = useScope()
  const to = filters.to ?? today
  const from = filters.from ?? (to && yearStart(to))
  const query = useRead('reports/income-statement', { from, to, branch }, { when: to !== '', keepPrevious: true })
  const data = query.data
  const base = data?.sections.find(({ currency }) => currency === 'IDR') ?? data?.sections[0]

  usePageMessage(base && { text: t('income.message', { amount: formatMoneyWithSymbol(base.netResult, base.currency) }) })

  const rows = (): CsvRow[] => [
    [t('currency'), t('group'), 'GL', t('account'), t('amount')],
    ...(data?.sections ?? []).flatMap((section) => [
      ...(['income', 'expense'] as const).flatMap((group) => section[group].map(({ gl, amount }) => [section.currency, t(`income.${group}`), gl, name('gl', gl), amount])),
      [section.currency, t('income.net'), '', t('income.net'), section.netResult],
    ]),
  ]
  return (
    <ReportPage
      id="income"
      scope={to && scopeText({ from, to, branch })}
      busy={query.fetching}
      file={data && { name: [t('income.file'), from, to, branch], rows }}
      filters={
        <FilterBar active={[filters.from, filters.to, branch].filter(Boolean).length} onClear={() => setFilters({ from: undefined, to: undefined, branch: undefined })}>
          <DateFilter id="income-from" label={word('scope.from')} value={from} max={to} onChange={(next) => setFilters({ from: next })} />
          <DateFilter id="income-to" label={word('scope.to')} value={to} min={from} max={today} onChange={(next) => setFilters({ to: next })} />
          <BranchFilter id="income-branch" value={branch} onChange={(next) => setFilters({ branch: next })} />
        </FilterBar>
      }
    >
      <Ready query={query} permission="report:finance">
        {({ sections }) =>
          sections.length === 0 ? (
            <EmptyState title={t('income.empty')}>{t('income.emptyBody')}</EmptyState>
          ) : (
            <>
              {sections.toSorted((left, right) => byCurrency(left.currency, right.currency)).map((section) => (
                <Section key={section.currency} title={section.currency} flush>
                  <div className={styles.single}>
                    <Account
                      caption={`${t('income')}, ${section.currency}`}
                      heading={t('account')}
                      currency={section.currency}
                      scope={{ branch, from, to }}
                      groups={[
                        { title: t('income.income'), rows: section.income, total: { label: t('income.total.income'), value: section.totalIncome } },
                        { title: t('income.expense'), rows: section.expense, total: { label: t('income.total.expense'), value: section.totalExpense } },
                      ]}
                      total={{ label: t('income.net'), value: section.netResult }}
                    />
                  </div>
                </Section>
              ))}
              <p className={styles.help}>{t('income.closing')}</p>
              <LinesNote />
            </>
          )
        }
      </Ready>
    </ReportPage>
  )
}
