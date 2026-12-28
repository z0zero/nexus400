import { byCurrency, yearStart } from '@/data/books'
import type { DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import { reports } from '@/i18n/reports.id'
import { useNames } from '@/i18n/useNames'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage } from '@/lib/dock'
import { add, formatMoney, isZero } from '@/lib/money'
import { href } from '@/lib/router'
import { Section } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Account } from './Account'
import { DateBranchFilters, LinesNote, ReportPage, useScope, useScopeText } from './ReportPage'
import styles from './Reports.module.css'

type SheetSection = DataOf<'reports/balance-sheet'>['sections'][number]

/** Both sides beside each other, so that the last line of each can be compared at a glance. */
function BothSides({ section, date, branch }: { section: SheetSection; date: string; branch: string | undefined }) {
  const t = useT(reports)
  const { currency, difference } = section
  const scope = { branch, from: yearStart(date), to: date }
  const period = new URLSearchParams({ from: scope.from, to: date, ...(branch && { branch }) })
  const balanced = isZero(difference)
  return (
    <Section title={currency} note={<StatusWord code={balanced ? 'PASS' : 'FAIL'} word={balanced ? t('balance.ok') : t('balance.off', { amount: formatMoney(difference, currency) })} />} flush>
      <div className={styles.sides}>
        <Account caption={`${t('balance.assets')}, ${currency}`} heading={t('balance.assets')} currency={currency} scope={scope} groups={[{ title: t('balance.assets'), rows: section.assets }]} total={{ label: t('balance.total.assets'), value: section.totalAssets }} />
        <Account
          caption={`${t('balance.sources')}, ${currency}`}
          heading={t('balance.sources')}
          currency={currency}
          scope={scope}
          groups={[
            { title: t('balance.liabilities'), rows: section.liabilities, total: { label: t('balance.total.liabilities'), value: section.totalLiabilities } },
            {
              title: t('balance.equity'),
              rows: section.equity,
              extra: { label: <a className={styles.quiet} href={href(`/reports/income-statement?${period}`)}>{t('balance.current')}</a>, value: section.currentResult },
              total: { label: t('balance.total.equity'), value: section.totalEquity },
            },
          ]}
          total={{ label: t('balance.total.sources'), value: add(section.totalLiabilities, section.totalEquity) }}
        />
      </div>
    </Section>
  )
}

export default function BalancePage() {
  const t = useT(reports)
  const name = useNames()
  const scopeText = useScopeText()
  const { filters, branch, date } = useScope()
  const query = useRead('reports/balance-sheet', { businessDate: filters.date, branch }, { keepPrevious: true })
  const data = query.data
  const balanced = data?.sections.every(({ difference }) => isZero(difference))

  usePageMessage(data && data.sections.length > 0 ? { text: t(balanced ? 'balance.message.ok' : 'balance.message.off'), tone: balanced ? 'ok' : 'fail' } : undefined)

  const rows = (): CsvRow[] => [
    [t('currency'), t('group'), 'GL', t('account'), t('amount')],
    ...(data?.sections ?? []).flatMap((section) => [
      ...(['assets', 'liabilities', 'equity'] as const).flatMap((group) => section[group].map(({ gl, amount }) => [section.currency, t(`balance.${group}`), gl, name('gl', gl), amount])),
      [section.currency, t('balance.equity'), '', t('balance.current'), section.currentResult],
    ]),
  ]
  return (
    <ReportPage id="balance" scope={date && scopeText({ to: date, branch })} busy={query.fetching} file={data && { name: [t('balance.file'), data.businessDate, branch], rows }} filters={<DateBranchFilters id="balance" />}>
      <Ready query={query} permission="report:finance">
        {({ sections, businessDate }) =>
          sections.length === 0 ? (
            <EmptyState title={t('balance.empty')}>{t('balance.emptyBody')}</EmptyState>
          ) : (
            <>
              {sections.toSorted((left, right) => byCurrency(left.currency, right.currency)).map((section) => (
                <BothSides key={section.currency} section={section} date={businessDate} branch={branch} />
              ))}
              <LinesNote />
            </>
          )
        }
      </Ready>
    </ReportPage>
  )
}
