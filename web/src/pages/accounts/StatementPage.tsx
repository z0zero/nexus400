import { useState } from 'react'
import type { PageProps } from '@/app/area'
import { useRead } from '@/data/query'
import { accounts } from '@/i18n/accounts.id'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { ExportActions } from '@/ui/ExportActions'
import { Facts } from '@/ui/Facts'
import { TextInput } from '@/ui/Field'
import { Filter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { Position } from '@/ui/Position'
import { PrintOrigin } from '@/ui/PrintOrigin'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Segments } from '@/ui/Tabs'
import { MAX_DAYS, periodRange, PERIODS, rangeProblem, type Period, type Range, type Statement } from './statement'
import { StatementTable } from './StatementTable'
import styles from './Accounts.module.css'

const PROBLEM = 'statement-problem'

function Paper({ range, customer, accountNo, product, branch, currency }: { range: Range; customer: string; accountNo: string; product: string; branch: string; currency: string }) {
  const t = useT(accounts)
  const name = useNames()
  const language = useLanguage()
  return (
    <Section title={t('paper')}>
      <Facts
        items={[
          { label: t('col.customer'), value: <strong>{customer}</strong> },
          { label: t('col.number'), value: <Identifier value={accountNo} /> },
          { label: t('col.product'), value: `${name('product', product)}, ${currency}` },
          { label: t('col.branch'), value: name('branch', branch) },
          { label: t('statement.period'), value: t('statement.range', { from: formatDate(range.from, language), to: formatDate(range.to, language) }) },
          { label: t('paper.note'), value: t('paper.noteText'), wide: true },
        ]}
      />
    </Section>
  )
}

function Content({ accountNo, businessDate }: { accountNo: string; businessDate: string }) {
  const t = useT(accounts)
  const word = useT(common)
  const name = useNames()
  const remark = useRemark()
  const language = useLanguage()
  const [query, setQuery] = useQueryState()
  const initial: Range = { ...periodRange('MONTH', businessDate), ...(query.to ? { to: query.to } : {}), ...(query.from ? { from: query.from } : {}) }
  const [typed, setTyped] = useState(initial)
  const problem = rangeProblem(typed, businessDate)
  // The last good range stays on screen while a date is being changed.
  const [range, setRange] = useState(problem ? periodRange('MONTH', businessDate) : initial)
  const statement = useRead('accounts/{accountNo}/statement', { accountNo, ...range }, { keepPrevious: true })
  const change = (next: Range) => {
    setTyped(next)
    if (rangeProblem(next, businessDate)) return
    setRange(next)
    setQuery({ ...next })
  }
  const period = PERIODS.find((one) => {
    const { from, to } = periodRange(one, businessDate)
    return from === typed.from && to === typed.to
  })
  const { data } = statement
  const file = (found: Statement): CsvRow[] => [
    [t('entry.date'), t('entry.reference'), t('entry.type'), t('entry.description'), word('debit'), word('credit'), t('entry.balance')],
    [found.from, '', t('opening'), '', '', '', found.opening],
    ...found.lines.map((line) => [line.businessDate, line.reference, name('txn', line.txnCode), remark(line), line.drCr === 'D' ? line.amount : '', line.drCr === 'C' ? line.amount : '', line.balanceAfter]),
  ]
  usePageMessage(problem ? { text: t(`range.${problem}`, { days: MAX_DAYS }), tone: 'fail' } : data && { text: t('statement.message', { count: data.lines.length, from: formatDate(range.from, language), to: formatDate(range.to, language) }) })
  usePrimaryAction(data && !problem ? { label: t('statement.print'), run: () => window.print() } : undefined)
  const invalid = (field: keyof Range) => problem !== undefined && (problem !== 'FUTURE' || field === 'to')
  return (
    <div className={styles.statement}>
      <Sheet busy={statement.fetching}>
        <div className={styles.period} data-print="hide">
          <Segments<Period | ''> label={t('statement.period')} value={period ?? ''} options={PERIODS.map((value) => ({ value, label: t(`period.${value}`) }))} onChange={(value) => value && change(periodRange(value, businessDate))} />
          <div className={styles.dates}>
            {(['from', 'to'] as const).map((field) => (
              <Filter key={field} id={`statement-${field}`} label={t(`statement.${field}`)}>
                <TextInput id={`statement-${field}`} type="date" required max={businessDate} value={typed[field]} invalid={invalid(field)} aria-describedby={problem ? PROBLEM : undefined} onChange={(event) => change({ ...typed, [field]: event.target.value })} />
              </Filter>
            ))}
          </div>
          {problem && (
            <p id={PROBLEM} className={styles.problem} role="alert">
              {t(`range.${problem}`, { days: MAX_DAYS })}
            </p>
          )}
        </div>
        <Ready query={statement} permission="account:read">
          {(found) => (
            <>
              <div className={styles.paper}>
                <Paper range={found} customer={found.customerName} accountNo={found.accountNo} product={found.productCode} branch={found.branch} currency={found.currency} />
              </div>
              <Section title={t('statement.balance')} note={t('statement.range', { from: formatDate(found.from, language), to: formatDate(found.to, language) })}>
                <Position
                  currency={found.currency}
                  terms={[
                    { label: t('opening'), value: found.opening },
                    { label: t('credits'), value: found.totals.creditAmount, sign: '+' },
                    { label: t('debits'), value: found.totals.debitAmount, sign: '\u2212' },
                  ]}
                  total={{ label: t('closing'), value: found.closing }}
                />
              </Section>
              {found.lines.length > 0 ? (
                <Section title={t('entries')} note={t('entries.count', { count: found.lines.length })} actions={<ExportActions name={['statement', found.accountNo, found.from, found.to].join('-')} rows={() => file(found)} />} flush>
                  <StatementTable statement={found} totals />
                </Section>
              ) : (
                <EmptyState title={t('statement.empty')}>{t('statement.emptyBody')}</EmptyState>
              )}
            </>
          )}
        </Ready>
      </Sheet>
      <PrintOrigin />
    </div>
  )
}

export default function StatementPage({ params }: PageProps) {
  const accountNo = (params.accountNo ?? '').replaceAll('-', '')
  const t = useT(accounts)
  const name = useNames()
  const query = useRead('accounts/{accountNo}', { accountNo })
  const day = useRead('system/business-day', {})
  const account = query.data
  return (
    <Page
      title={t('statement.title', { number: formatAccountNo(accountNo) })}
      code="NXACC03"
      sub={account && t('account.sub', { customer: account.customerName, product: name('product', account.productCode), branch: name('branch', account.branch) })}
      tools={
        account && (
          <ButtonRow>
            <LinkButton to={`/accounts/${accountNo}`}>{t('account.open')}</LinkButton>
          </ButtonRow>
        )
      }
    >
      <Ready
        query={query}
        permission="account:read"
        missing={
          <Sheet>
            <EmptyState title={t('account.missing', { number: formatAccountNo(accountNo) })} action={<LinkButton to="/accounts">{t('account.find')}</LinkButton>}>
              {t('account.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {() => <Ready query={day}>{({ businessDate }) => <Content key={accountNo} accountNo={accountNo} businessDate={businessDate} />}</Ready>}
      </Ready>
    </Page>
  )
}
