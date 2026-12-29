import { rolesWith } from '@/data/catalog'
import { useCollected } from '@/data/collect'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useRecordIntent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { useRoleList } from '@/i18n/useRoleList'
import { focusTitle } from '@/lib/arrival'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useQueryState } from '@/lib/router'
import { ActAs } from '@/ui/ActAs'
import { Button } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { Pick } from '@/ui/Pick'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, LoadingState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Segments } from '@/ui/Tabs'
import { CheckDialog } from './CheckDialog'
import { ExceptionDialog } from './ExceptionDialog'
import { countOf, failed, findException, findRun, type Check, type ExceptionRow, type ExceptionStatus, type Run } from './rules'
import { useDetail, useStarter } from './useDetail'
import styles from './Reconciliation.module.css'

const SIZE = 10
const LISTED = 25
const RUNNERS = rolesWith('recon:run')

function Checks({ run, onOpen }: { run: Run; onOpen: (check: Check) => void }) {
  const t = useT(reconciliation)
  const detailOf = useDetail()
  const columns: readonly Column<Check>[] = [
    { id: 'check', header: t('col.check'), slot: 'primary', cell: ({ check }) => <strong className="nowrap">{t(`check.${check}`)}</strong> },
    { id: 'rule', header: t('col.rule'), slot: 'meta', cell: ({ check, detail }) => (detail ? `${t(`rule.${check}`)}. ${detailOf(detail)}` : t(`rule.${check}`)) },
    { id: 'difference', header: t('col.difference'), slot: 'amount', align: 'end', cell: ({ difference }) => formatMoney(difference, 'IDR') },
    { id: 'result', header: t('col.result'), slot: 'status', cell: ({ result }) => <StatusWord code={result} /> },
    { id: 'open', header: t('col.sides'), slot: 'action', cell: (check) => <Button look="quiet" className={styles.inCell} aria-label={t('open.check', { check: t(`check.${check.check}`) })} onClick={() => onOpen(check)}>{t('open')}</Button> },
  ]
  return (
    <Section title={t('checks')} note={t('checks.note', { passed: run.checks.length - failed(run), total: run.checks.length })} flush>
      <LedgerTable caption={t('checks')} columns={columns} rows={run.checks} rowKey={({ check }) => check} rowName={({ check }) => t(`check.${check}`)} onOpen={onOpen} />
    </Section>
  )
}

function Exceptions({ status, page, onStatus, onPage, onOpen }: { status: ExceptionStatus; page: number; onStatus: (status: ExceptionStatus) => void; onPage: (page: number) => void; onOpen: (row: ExceptionRow) => void }) {
  const t = useT(reconciliation)
  const language = useLanguage()
  const detailOf = useDetail()
  const query = useRead('recon/exceptions', { status, page, size: LISTED }, { keepPrevious: true })
  const columns: readonly Column<ExceptionRow>[] = [
    { id: 'opened', header: t('exc.opened'), slot: 'meta', cell: (row) => <span className="nowrap">{formatDateTime(row.openedAt, language)}</span> },
    { id: 'id', header: t('exc.id'), slot: 'metaEnd', cell: (row) => <Pick className="mono nowrap" onClick={() => onOpen(row)}>{row.exceptionId}</Pick> },
    { id: 'type', header: t('exc.type'), slot: 'primary', cell: (row) => t(`check.${row.type}`) },
    { id: 'detail', header: status === 'OPEN' ? t('exc.detail') : t('exc.note'), cell: (row) => (status === 'OPEN' ? detailOf(row.detail, row.sourceRef) : (row.resolutionNote ?? t('exc.byOrder'))) },
    { id: 'amount', header: t('exc.amount'), slot: 'amount', align: 'end', cell: ({ amount, currency }) => amount !== null && <><Money value={amount} currency={currency ?? 'IDR'} /> <span className="help">{currency ?? 'IDR'}</span></> },
    { id: 'status', header: t('exc.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} /> },
  ]
  const choice = (
    <div className={styles.choice}>
      <Segments label={t('exceptions.choice')} options={[{ value: 'OPEN', label: t('exceptions.open') }, { value: 'RESOLVED', label: t('exceptions.resolved') }]} value={status} onChange={(next) => onStatus(next as ExceptionStatus)} />
    </div>
  )
  return (
    <Ready query={query}>
      {({ items, total }) => (
        <Section title={t('exceptions')} note={t('exceptions.count', { count: total, state: t(status === 'OPEN' ? 'exceptions.open' : 'exceptions.resolved').toLowerCase() })} flush>
          {choice}
          {total === 0 ? (
            <p>{status === 'OPEN' ? `${t('exceptions.none')}. ${t('exceptions.noneBody')}` : t('exceptions.noneResolved')}</p>
          ) : (
            <>
              <LedgerTable caption={t('exceptions')} columns={columns} rows={items} rowKey={(row) => row.exceptionId} rowName={(row) => row.exceptionId} onOpen={onOpen} />
              <Pagination page={page} size={LISTED} total={total} onPage={onPage} />
            </>
          )}
        </Section>
      )}
    </Ready>
  )
}

/** Every run with its result. The one on screen is marked. */
function Runs({ runs, total, page, current, onOpen, onPage }: { runs: readonly Run[]; total: number; page: number; current: string; onOpen: (run: Run) => void; onPage: (page: number) => void }) {
  const t = useT(reconciliation)
  const language = useLanguage()
  const starter = useStarter()
  const columns: readonly Column<Run>[] = [
    { id: 'at', header: t('run.at'), slot: 'primary', cell: (row) => <span className="nowrap">{formatDateTime(row.runAt, language)}</span> },
    { id: 'id', header: t('run.id'), slot: 'metaEnd', cell: (row) => <Pick className="mono nowrap" onClick={() => onOpen(row)}>{row.reconId}</Pick> },
    { id: 'date', header: t('run.date'), slot: 'meta', cell: (row) => <span className="nowrap">{formatDate(row.businessDate, language)}</span> },
    { id: 'by', header: t('run.by'), slot: 'meta', cell: (row) => starter(row.triggeredBy) },
    { id: 'result', header: t('result'), slot: 'status', cell: (row) => <StatusWord code={row.result} word={t(`result.${row.result}`, { count: countOf(row) })} /> },
  ]
  return (
    <Section title={t('runs')} note={t('runs.note')} flush>
      <LedgerTable caption={t('runs')} columns={columns} rows={runs} rowKey={(row) => row.reconId} rowName={(row) => row.reconId} onOpen={onOpen} currentKey={current} />
      <Pagination page={page} size={SIZE} total={total} onPage={onPage} />
    </Section>
  )
}

export default function ReconciliationPage() {
  const t = useT(reconciliation)
  const language = useLanguage()
  const list = useRoleList()
  const { can, usersOf } = useSession()
  const starter = useStarter()
  const intent = useRecordIntent('RECONCILE')
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const status: ExceptionStatus = filters.exceptions === 'resolved' ? 'RESOLVED' : 'OPEN'
  const newest = useRead('recon/runs', { size: 1 })
  const history = useRead('recon/runs', { page, size: SIZE }, { keepPrevious: true })
  const latest = newest.data?.items[0]
  const listed = history.data?.items.find(({ reconId }) => reconId === filters.run)
  const wanted = useCollected('run', { id: filters.run ?? '' }, findRun, filters.run !== undefined && history.data !== undefined && !listed)
  const chosen = listed ?? wanted.data ?? undefined
  const missing = filters.run !== undefined && wanted.data === null
  const shown = filters.run === undefined || missing ? latest : chosen
  const old = shown !== undefined && shown.reconId !== latest?.reconId
  const check = shown?.checks.find((one) => one.check === filters.check)
  const { data: exception } = useCollected('exception', { id: filters.exception ?? '' }, findException, filters.exception !== undefined)
  const sending = intent.phase.at === 'SENDING'

  const message = (): Message | undefined => {
    if (sending) return { text: t('running') }
    if (!newest.data) return undefined
    if (!latest) return { text: t(can('recon:run') ? 'message.none' : 'message.noneOther') }
    if (missing) return { text: t('message.missing', { id: filters.run ?? '' }) }
    if (!shown) return undefined
    if (old) return { text: t('message.old', { id: shown.reconId, time: formatDateTime(shown.runAt, language) }) }
    return { text: t(`message.${shown.result}`, { count: countOf(shown), id: shown.reconId, time: formatTime(shown.runAt, true) }), tone: shown.result === 'PASS' ? 'ok' : 'fail' }
  }
  usePageMessage(message())
  const run = async () => {
    // A finished run is a finished intent. The next press is a new one and needs its own key.
    if (intent.phase.at === 'DONE') intent.restart()
    const phase = await intent.send('RECONCILE', {})
    if (phase.at === 'DONE') setFilters({ run: undefined, page: undefined })
  }
  usePrimaryAction(can('recon:run') && intent.phase.at !== 'UNKNOWN' ? { label: t('run'), run: () => void run(), busy: sending } : undefined)

  const exceptions = <Exceptions status={status} page={Number(filters.exceptionPage) || 0} onPage={(next) => setFilters({ exceptionPage: next ? String(next) : undefined })} onStatus={(next) => setFilters({ exceptions: next === 'RESOLVED' ? 'resolved' : undefined, exceptionPage: undefined })} onOpen={({ exceptionId }) => setFilters({ exception: exceptionId })} />
  return (
    <Page title={t('title')} code="NXREC01" sub={t('sub')}>
      <Sheet busy={sending}>
        <IntentOutcome intent={intent} onSettled={() => focusTitle()} />
        <Ready query={newest} permission="recon:read">
          {() =>
            shown ? (
              <>
                <Section title={t(old ? 'run.old' : 'run.latest')} note={shown.reconId} actions={old && <Button onClick={() => setFilters({ run: undefined })}>{t('runs.latest')}</Button>}>
                  <Facts
                    items={[
                      { label: t('result'), value: <StatusWord code={shown.result} word={t(`result.${shown.result}`, { count: countOf(shown) })} /> },
                      { label: t('run.at'), value: formatDateTime(shown.runAt, language) },
                      { label: t('run.by'), value: starter(shown.triggeredBy) },
                      { label: t('run.date'), value: formatDate(shown.businessDate, language) },
                    ]}
                  />
                </Section>
                <Checks run={shown} onOpen={(one) => setFilters({ check: one.check })} />
                {exceptions}
                {history.data && history.data.total > 1 && (
                  <Runs runs={history.data.items} total={history.data.total} page={page} current={shown.reconId} onOpen={({ reconId }) => setFilters({ run: reconId === latest?.reconId ? undefined : reconId })} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
                )}
              </>
            ) : latest ? (
              <LoadingState />
            ) : (
              <>
                {can('recon:run') ? (
                  <EmptyState title={t('checks.empty')}>{t('checks.emptyBody')}</EmptyState>
                ) : (
                  <EmptyState title={t('checks.empty')} action={<ActAs users={usersOf(RUNNERS)} />}>
                    {t('checks.emptyOther', { roles: list(RUNNERS) })}
                  </EmptyState>
                )}
                {exceptions}
              </>
            )
          }
        </Ready>
      </Sheet>
      {shown && check && <CheckDialog run={shown} check={check} onClose={() => setFilters({ check: undefined })} />}
      {exception && <ExceptionDialog key={exception.exceptionId} row={exception} onRun={(reconId) => setFilters({ exception: undefined, run: reconId === latest?.reconId ? undefined : reconId })} onClose={() => setFilters({ exception: undefined })} />}
    </Page>
  )
}
