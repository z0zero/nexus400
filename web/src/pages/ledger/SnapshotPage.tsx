import { balanceIn, byCurrency, CURRENCIES, readBranchBooks, type TrialBalance } from '@/data/books'
import { readAll, useCollected } from '@/data/collect'
import type { BankClient } from '@/data/client'
import type { DataOf, Schemas } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { ledger } from '@/i18n/ledger.id'
import { useNames } from '@/i18n/useNames'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { add, fromMinor, isZero, subtract, type Decimal } from '@/lib/money'
import { NARROW, useMedia } from '@/lib/useMedia'
import { Button } from '@/ui/Button'
import { ExportActions } from '@/ui/ExportActions'
import { FilterBar } from '@/ui/FilterBar'
import { TotalRow } from '@/ui/keyColumns'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { BranchFilter, DateFilter } from '@/ui/ScopeFilter'
import { Segments } from '@/ui/Tabs'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { useScopeFilters } from '@/ui/useScopeFilters'
import { wholeNumbers } from '@/ui/wholeNumbers'
import { GlCell } from './GlCell'
import { Sided } from './Sided'
import styles from './Ledger.module.css'

type Snapshot = DataOf<'gl/snapshots'>['items'][number]
type Kind = Schemas['BatchKind']

/** Every balance one batch stored, and the ledger of the same date to hold it against. */
interface Scope {
  businessDate: string
  branch?: string
  withLedger: boolean
}

const readDay = async (client: BankClient, { businessDate, branch, withLedger }: Scope, signal: AbortSignal): Promise<{ rows: Snapshot[]; books: TrialBalance[] }> => {
  const [rows, books] = await Promise.all([readAll(client, 'gl/snapshots', { businessDate, branch }, signal), withLedger ? readBranchBooks(client, { businessDate }, signal) : []])
  return { rows, books }
}

const sum = (rows: readonly Snapshot[]): Decimal => rows.reduce((total, { closingBalance }) => add(total, closingBalance), '0.00')

interface StoredProps {
  rows: readonly Snapshot[]
  currency: string
  /** The batch that stored them, in words. */
  batch: string
  /** What the ledger says now. Without the right to read it, only the stored balance is shown. */
  ledgerOf?: (row: Snapshot) => Decimal
}

function Stored({ rows, currency, batch, ledgerOf }: StoredProps) {
  const t = useT(ledger)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const date = rows[0]?.businessDate ?? ''
  const narrow = useMedia(NARROW)
  const branchOf = ({ branch }: Snapshot) => <span className="nowrap">{name('branch', branch)}</span>
  const gl = ({ gl: code, branch }: Snapshot) => <GlCell gl={code} scope={ledgerOf ? { currency, branch, to: date } : undefined} />
  const stored = ({ closingBalance }: Snapshot) => <Sided value={closingBalance} currency={currency} />
  const change = (row: Snapshot) => {
    const posted = ledgerOf ? subtract(ledgerOf(row), row.closingBalance) : '0.00'
    return isZero(posted) ? undefined : <Sided value={posted} currency={currency} />
  }
  // A phone has room for one column of amounts. What moved since stands under what was stored, and the GL leads to the ledger.
  const phone: readonly Column<Snapshot>[] = [
    { id: 'gl', header: t('col.gl'), cell: (row) => <>{gl(row)}<span className="help">{branchOf(row)}</span></> },
    { id: 'stored', header: t('snapshots.col.stored'), align: 'end', cell: (row) => <>{stored(row)}{change(row) && <div className={`help ${styles.since}`}>{t('snapshots.col.change')} <span className="nowrap">{change(row)}</span></div>}</> },
  ]
  // The tables of all currencies have the same widths, so their figures stand under each other.
  const figure = ledgerOf ? '17%' : '24%'
  const desk: readonly Column<Snapshot>[] = [
    { id: 'gl', header: t('col.gl'), cell: gl },
    { id: 'branch', header: word('scope.branch'), width: '18%', cell: branchOf },
    { id: 'stored', header: t('snapshots.col.stored'), align: 'end', width: figure, cell: stored },
    ...(ledgerOf
      ? ([
          { id: 'ledger', header: t('snapshots.col.ledger'), align: 'end', width: figure, cell: (row) => <Sided value={ledgerOf(row)} currency={currency} /> },
          { id: 'change', header: t('snapshots.col.change'), align: 'end', width: figure, cell: change },
        ] satisfies Column<Snapshot>[])
      : []),
  ]
  const columns = narrow ? phone : desk
  return (
    <Section title={currency} note={<>{wholeNumbers(`${batch}, ${formatDate(date, language)}`)}<br />{t('snapshots.count', { count: rows.length })}</>} flush>
      <div className={styles.trial}>
        <LedgerTable
          caption={t('snapshots.table', { currency })}
          columns={columns}
          rows={rows}
          rowKey={({ branch, gl }) => `${branch}-${gl}`}
          rowName={({ gl }) => gl}
          tabular
          footer={<TotalRow label={t('snapshots.total')} columns={columns} totals={{ stored: <Sided value={sum(rows)} currency={currency} /> }} />}
        />
      </div>
    </Section>
  )
}

export default function SnapshotPage() {
  const t = useT(ledger)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const { can } = useSession()
  const { filters, setFilters, today } = useScopeFilters()
  const newest = useRead('gl/snapshots', { page: 0, size: 1 })
  const latest = newest.data?.items[0]?.businessDate
  const date = filters.date ?? latest ?? ''
  const withLedger = can('gl:read')
  const query = useCollected('snapshot day', { businessDate: date, branch: filters.branch, withLedger }, readDay, date !== '')
  const kinds = [...new Set(query.data?.rows.map(({ kind }) => kind))]
  const kind = kinds.find((one) => one === filters.kind) ?? kinds[0]
  const rows = (query.data?.rows ?? []).filter((row) => row.kind === kind)
  const books = query.data?.books ?? []
  const ledgerOf = (row: Snapshot): Decimal => fromMinor(balanceIn(books, row.branch, row.gl, row.currency))
  const moved = withLedger ? rows.filter((row) => !isZero(subtract(ledgerOf(row), row.closingBalance))).length : 0
  const named = formatDate(date, language)

  usePageMessage(rows.length > 0 && withLedger ? { text: moved === 0 ? t('snapshots.same', { date: named }) : t('snapshots.moved', { count: moved }), tone: moved === 0 ? 'ok' : 'info' } : undefined)

  const file = (): CsvRow[] => [
    [word('scope.date'), t('snapshots.batch'), word('scope.branch'), t('col.gl'), t('line.what'), word('scope.currency'), t('snapshots.col.stored')],
    ...rows.map((row) => [row.businessDate, row.kind, row.branch, row.gl, name('gl', row.gl), row.currency, row.closingBalance]),
  ]
  return (
    <Page title={t('snapshots.title')} code="NXGLB03" sub={t('snapshots.sub')} tools={rows.length > 0 && <ExportActions name={[t('snapshots.file'), date, kind, filters.branch].filter(Boolean).join('-')} rows={file} />}>
      <Sheet busy={query.fetching}>
        <Ready query={newest} permission="gl:read">
          {({ total }) =>
            total === 0 ? (
              <EmptyState title={t('snapshots.none')}>{t('snapshots.noneBody')}</EmptyState>
            ) : (
              <>
                <FilterBar active={[filters.date, filters.branch].filter(Boolean).length} onClear={() => setFilters({ date: undefined, branch: undefined })}>
                  <DateFilter id="snapshot-date" label={word('scope.date')} value={date} max={today} onChange={(next) => setFilters({ date: next === latest ? undefined : next })} />
                  <BranchFilter id="snapshot-branch" value={filters.branch} onChange={(next) => setFilters({ branch: next })} />
                </FilterBar>
                <Ready query={query} permission="gl:read">
                  {() =>
                    rows.length === 0 ? (
                      <EmptyState title={t('snapshots.noneDate')} action={latest && <Button onClick={() => setFilters({ date: undefined })}>{t('snapshots.newest', { date: formatDate(latest, language) })}</Button>}>
                        {latest && t('snapshots.noneDateBody', { date: formatDate(latest, language) })}
                      </EmptyState>
                    ) : (
                      <>
                        {kinds.length > 1 && kind && (
                          <div className={styles.choice} data-print="hide">
                            <Segments label={t('snapshots.batch')} options={kinds.map((one) => ({ value: one, label: t(`snapshots.kind.${one as Exclude<Kind, 'SOD'>}`) }))} value={kind} onChange={(next) => setFilters({ kind: next })} />
                          </div>
                        )}
                        {CURRENCIES.filter((currency) => rows.some((row) => row.currency === currency)).toSorted(byCurrency).map((currency) => (
                          <Stored key={currency} rows={rows.filter((row) => row.currency === currency)} currency={currency} batch={t(`snapshots.kind.${kind as Exclude<Kind, 'SOD'>}`)} ledgerOf={withLedger ? ledgerOf : undefined} />
                        ))}
                        <p className={styles.help}>{t('side.note')}.</p>
                      </>
                    )
                  }
                </Ready>
              </>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
