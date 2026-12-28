import type { DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useIntent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'
import { Facts } from '@/ui/Facts'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'

type Run = DataOf<'recon/runs'>['items'][number]
type Check = Run['checks'][number]
type OpenException = DataOf<'recon/exceptions'>['items'][number]

const failed = (run: Run) => run.checks.filter(({ result }) => result === 'FAIL').length
const countOf = (run: Run) => (run.result === 'PASS' ? run.checks.length : failed(run))

function Checks({ run }: { run: Run }) {
  const t = useT(reconciliation)
  const columns: readonly Column<Check>[] = [
    { id: 'check', header: t('col.check'), slot: 'primary', cell: ({ check }) => <strong>{t(`check.${check}`)}</strong> },
    { id: 'rule', header: t('col.rule'), slot: 'meta', cell: ({ check, detail }) => (detail ? `${t(`rule.${check}`)}. ${detail}` : t(`rule.${check}`)) },
    { id: 'difference', header: t('col.difference'), slot: 'amount', align: 'end', cell: ({ difference }) => <Money value={difference} currency="IDR" /> },
    { id: 'result', header: t('col.result'), slot: 'status', cell: ({ result }) => <StatusWord code={result} /> },
  ]
  return (
    <Section title={t('checks')} note={t('checks.note', { passed: run.checks.length - failed(run), total: run.checks.length })} flush>
      <LedgerTable caption={t('checks')} columns={columns} rows={run.checks} rowKey={({ check }) => check} rowName={({ check }) => t(`check.${check}`)} />
    </Section>
  )
}

function Exceptions() {
  const t = useT(reconciliation)
  const language = useLanguage()
  const query = useRead('recon/exceptions', { status: 'OPEN', size: 20 })
  const columns: readonly Column<OpenException>[] = [
    { id: 'opened', header: t('exc.opened'), slot: 'meta', cell: (row) => <span className="nowrap">{formatDateTime(row.openedAt, language)}</span> },
    { id: 'id', header: t('exc.id'), slot: 'metaEnd', cell: (row) => <span className="mono">{row.exceptionId}</span> },
    { id: 'type', header: t('exc.type'), slot: 'primary', cell: (row) => t(`check.${row.type}`) },
    { id: 'detail', header: t('exc.detail'), cell: (row) => row.detail },
    { id: 'amount', header: t('exc.amount'), slot: 'amount', align: 'end', cell: (row) => row.amount !== null && <Money value={row.amount} currency={row.currency ?? 'IDR'} /> },
    { id: 'status', header: t('exc.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} /> },
  ]
  return (
    <Ready query={query}>
      {({ items, total }) => (
        <Section title={t('exceptions')} note={String(total)} flush={total > 0}>
          {total === 0 ? (
            <p>
              {t('exceptions.none')}. {t('exceptions.noneBody')}
            </p>
          ) : (
            <LedgerTable caption={t('exceptions')} columns={columns} rows={items} rowKey={(row) => row.exceptionId} rowName={(row) => row.exceptionId} />
          )}
        </Section>
      )}
    </Ready>
  )
}

function EarlierRuns({ runs }: { runs: readonly Run[] }) {
  const t = useT(reconciliation)
  const language = useLanguage()
  const { users } = useSession()
  const columns: readonly Column<Run>[] = [
    { id: 'at', header: t('run.at'), slot: 'primary', cell: (row) => formatDateTime(row.runAt, language) },
    { id: 'id', header: t('run.id'), slot: 'metaEnd', cell: (row) => <span className="mono">{row.reconId}</span> },
    { id: 'by', header: t('run.by'), slot: 'meta', cell: (row) => users.find(({ userId }) => userId === row.triggeredBy)?.name ?? row.triggeredBy },
    { id: 'result', header: t('result'), slot: 'status', cell: (row) => <StatusWord code={row.result} /> },
  ]
  return (
    <Section title={t('earlier')} note={String(runs.length)} flush>
      <LedgerTable caption={t('earlier')} columns={columns} rows={runs} rowKey={(row) => row.reconId} rowName={(row) => row.reconId} />
    </Section>
  )
}

export default function ReconciliationPage() {
  const t = useT(reconciliation)
  const language = useLanguage()
  const { can, users } = useSession()
  const intent = useIntent()
  const query = useRead('recon/runs', { size: 10 })
  const latest = query.data?.items[0]
  const sending = intent.phase.at === 'SENDING'

  usePageMessage(
    sending
      ? { text: t('running') }
      : query.data && (latest ? { text: t(`message.${latest.result}`, { count: countOf(latest), id: latest.reconId, time: formatTime(latest.runAt, true) }), tone: latest.result === 'PASS' ? 'ok' : 'fail' } : { text: t('message.none') }),
  )
  const run = async () => {
    // A finished run is a finished intent. The next press is a new one and needs its own key.
    if (intent.phase.at === 'DONE') intent.restart()
    await intent.send('RECONCILE', {})
  }
  usePrimaryAction(can('recon:run') && intent.phase.at !== 'UNKNOWN' ? { label: t('run'), run: () => void run(), busy: sending } : undefined)

  return (
    <Page title={t('title')} code="NXREC01" sub={t('sub')}>
      <Sheet busy={sending}>
        <IntentOutcome intent={intent} onSettled={() => undefined} />
        <Ready query={query} permission="recon:read">
          {({ items }) =>
            latest ? (
              <>
                <Section title={t('result')} note={latest.reconId}>
                  <Facts
                    items={[
                      { label: t('result'), value: <StatusWord code={latest.result} word={t(`result.${latest.result}`, { count: countOf(latest) })} /> },
                      { label: t('run.at'), value: formatDateTime(latest.runAt, language) },
                      { label: t('run.by'), value: users.find(({ userId }) => userId === latest.triggeredBy)?.name ?? latest.triggeredBy },
                      { label: t('run.date'), value: formatDate(latest.businessDate, language) },
                    ]}
                  />
                </Section>
                <Checks run={latest} />
                <Exceptions />
                {items.length > 1 && <EarlierRuns runs={items.slice(1)} />}
              </>
            ) : (
              <>
                <EmptyState title={t('checks.empty')}>{t('checks.emptyBody')}</EmptyState>
                <Exceptions />
              </>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
