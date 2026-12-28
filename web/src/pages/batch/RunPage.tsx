import { useState } from 'react'
import type { PageProps } from '@/app/area'
import type { DataOf, Schemas } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { batch } from '@/i18n/batch.id'
import { useLanguage, useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { nav } from '@/i18n/nav.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDateTime, formatDuration } from '@/lib/format'
import { isZero } from '@/lib/money'
import { navigate, useQueryState } from '@/lib/router'
import { LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Notice, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { RunDialog } from './RunDialog'
import { CompletedSteps } from './StepTables'
import { useBatchWords } from './useBatchWords'

type Run = DataOf<'batch/runs/{runId}'>
const SIZE = 12

function ClosingBalances({ run }: { run: Run }) {
  const t = useT(batch)
  const name = useNames()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const stored = run.steps.find(({ step }) => step === 'GL_SNAPSHOT')?.status === 'COMPLETED'
  const query = useRead('gl/snapshots', { businessDate: run.businessDate, kind: run.kind, page, size: SIZE }, { when: stored, keepPrevious: true })
  if (!stored)
    return (
      <Section title={t('balances')}>
        <p>{t('balances.wait')}</p>
      </Section>
    )
  const side = (row: Schemas['GlSnapshot'], credit: boolean) => !isZero(row.closingBalance) && row.closingBalance.startsWith('-') === credit && <Money value={row.closingBalance.replace('-', '')} currency={row.currency} />
  const columns: readonly Column<Schemas['GlSnapshot']>[] = [
    { id: 'gl', header: t('col.gl'), slot: 'primary', cell: ({ gl }) => `${gl} ${name('gl', gl)}` },
    { id: 'branch', header: t('col.branch'), slot: 'meta', cell: ({ branch }) => name('branch', branch) },
    { id: 'currency', header: t('col.currency'), slot: 'metaEnd', brief: ({ currency, closingBalance }) => (isZero(closingBalance) ? currency : `${t(closingBalance.startsWith('-') ? 'col.credit' : 'col.debit')}, ${currency}`), cell: ({ currency }) => currency },
    { id: 'debit', header: t('col.debit'), align: 'end', slot: 'amount', cell: (row) => side(row, false) },
    { id: 'credit', header: t('col.credit'), align: 'end', slot: 'amount', cell: (row) => side(row, true) },
  ]
  return (
    <Ready query={query}>
      {({ items, total }) => (
        <Section title={t('balances')} note={t('balances.note', { count: total })} flush>
          <LedgerTable caption={t('balances')} columns={columns} rows={items} rowKey={({ branch, gl, currency }) => `${branch}/${gl}/${currency}`} rowName={({ gl }) => `${gl} ${name('gl', gl)}`} />
          <Pagination page={page} size={SIZE} total={total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
        </Section>
      )}
    </Ready>
  )
}

function Stopped({ run }: { run: Run }) {
  const t = useT(batch)
  const text = useText()
  const words = useBatchWords()
  const failed = run.steps.find(({ status }) => status === 'FAILED')
  if (!failed) return null
  const reason = failed.errorDetail ?? ''
  // The server names the symbol of a refusal inside its sentence.
  const symbol = /\b[A-Z]+(?:_[A-Z]+)+\b(?=\.$)/.exec(reason)?.[0]
  return (
    <Notice tone="fail" title={t('stopped.title', { step: words.step(failed.step) })}>
      <p>{t('stopped.body')}</p>
      <p>{reason.includes('FAULT_INJECTED') ? t('stopped.fault') : t('stopped.reason', { reason: symbol ? text(errorText(symbol)) : reason })}</p>
      <p className="mono">NXB1703</p>
    </Notice>
  )
}

function Result({ run }: { run: Run }) {
  const t = useT(batch)
  const words = useBatchWords()
  const language = useLanguage()
  const { users } = useSession()
  const journals = run.steps.reduce((sum, { journalCount }) => sum + journalCount, 0)
  return (
    <Section title={t('result')} note={run.runId}>
      <Facts
        items={[
          { label: t('run.status'), value: run.status === 'RUNNING' ? <StatusWord code="POSTING" word={t('status.RUNNING')} /> : <StatusWord code={run.status} /> },
          { label: t('run.date'), value: words.date(run.businessDate) },
          { label: t('run.journals'), value: journals },
          { label: t('run.attempts'), value: run.attemptCount },
          { label: t('run.by'), value: users.find(({ userId }) => userId === run.startedBy)?.name ?? run.startedBy },
          { label: t('run.at'), value: formatDateTime(run.startedAt, language) },
          run.completedAt !== null && { label: t('run.end'), value: formatDateTime(run.completedAt, language) },
          run.durationMs !== null && { label: t('run.duration'), value: formatDuration(run.durationMs) },
        ]}
      />
    </Section>
  )
}

export default function RunPage({ params }: PageProps) {
  const id = params.runId ?? ''
  const t = useT(batch)
  const title = useT(nav)
  const words = useBatchWords()
  const { can, mode } = useSession()
  const [asking, setAsking] = useState(false)
  const query = useRead('batch/runs/{runId}', { runId: id })
  const { data: day } = useRead('system/business-day', {})
  const run = query.data
  const open = run?.steps.find(({ status }) => status !== 'COMPLETED')
  const text = run && { kind: words.kindInText(run.kind), date: words.date(run.businessDate) }
  const next = day?.requiredBatch

  usePageMessage(
    run && (open ? { text: t('message.failed', { step: words.step(open.step) }), tone: 'fail', code: 'NXB1703' } : { text: t('message.done', { kind: words.kind(run.kind), date: words.date(run.businessDate), id }), tone: 'ok' }),
  )
  const restart = open && { label: t('restart', text), run: () => setAsking(true) }
  // After a start of day the next batch is hours away, so it is not offered here.
  const follow = next && next.kind !== 'EOD' && { label: t('continue', { kind: words.kindInText(next.kind) }), run: () => navigate('/batch') }
  usePrimaryAction(run && can('batch:run') ? restart || follow || undefined : undefined)

  return (
    <Page title={run ? t('next.title', { kind: words.kind(run.kind), date: words.date(run.businessDate) }) : title('batchRun')} code="NXBAT02" sub={id} tools={<LinkButton to="/batch">{title('batch')}</LinkButton>}>
      <Sheet>
        <Ready
          query={query}
          permission="batch:read"
          missing={
            <EmptyState title={t('run.missing', { id })} action={<LinkButton to="/batch">{title('batch')}</LinkButton>}>
              {t('run.missingBody')}
            </EmptyState>
          }
        >
          {(data) => (
            <>
              <Stopped run={data} />
              <Result run={data} />
              <Section title={t('steps')} note={`${t('steps.count', { count: data.steps.length })}. ${mode === 'SIMULATION' ? t('steps.timed') : ''}`} flush>
                <CompletedSteps run={data} />
              </Section>
              {data.kind !== 'SOD' && <ClosingBalances run={data} />}
            </>
          )}
        </Ready>
      </Sheet>
      {asking && run && open && <RunDialog kind={run.kind} businessDate={run.businessDate} resumeAt={open.step} onClose={() => setAsking(false)} />}
    </Page>
  )
}
