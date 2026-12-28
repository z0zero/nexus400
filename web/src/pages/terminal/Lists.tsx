import { useState } from 'react'
import type { Approval, Journal } from '@/data/contract'
import { useRead } from '@/data/query'
import { batch } from '@/i18n/batch.id'
import { common } from '@/i18n/common.id'
import { session } from '@/i18n/session.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatDate, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { cycleOf, type CycleStop } from '@/pages/batch/cycle'
import { useBatchWords } from '@/pages/batch/useBatchWords'
import { LINES, ListPanel, type ListColumn } from './ListPanel'
import type { SessionControls } from './screens'

const pagesOf = (total: number | undefined) => Math.max(1, Math.ceil((total ?? 0) / LINES))
const moneyOf = (amount: string | null, currency: string | null) => (amount !== null && currency !== null ? `${formatMoney(amount, currency)} ${currency}` : '')

export function JournalList({ open, back }: SessionControls) {
  const t = useT(session)
  const word = useT(common)
  const name = useNames()
  const [page, setPage] = useState(0)
  const { data: day } = useRead('system/business-day', {})
  const { data, failure } = useRead('journals', { businessDate: day?.businessDate, page, size: LINES }, { when: day !== undefined, keepPrevious: true })
  const columns: readonly ListColumn<Journal>[] = [
    { header: t('inquiry.reference'), col: 6, span: 10, phone: 'lead', cell: ({ reference }) => reference },
    { header: t('journal.time'), col: 17, span: 6, cell: ({ postedAt }) => formatTime(postedAt) },
    { header: t('journal.type'), col: 24, span: 24, cell: ({ txnCode }) => name('txn', txnCode) },
    { header: t('journal.amount'), col: 46, span: 23, end: true, colour: 'trq', phone: 'lead', cell: ({ amount, currency }) => moneyOf(amount, currency) },
    { header: t('journal.status'), col: 71, span: 10, cell: ({ status }) => word(`status.${status}`) },
  ]
  return <ListPanel code="NXJRN01" title={t('menu.journal')} columns={columns} rows={data?.items} failure={failure} keyOf={({ reference }) => reference} nameOf={({ reference }) => reference} onDisplay={({ reference }) => void open({ at: 'INQUIRY', entry: reference })} onBack={back} empty={t('journal.empty')} page={page} pages={pagesOf(data?.total)} onPage={setPage} />
}

export function ApprovalList({ open, back }: SessionControls) {
  const t = useT(session)
  const word = useT(common)
  const name = useNames()
  const [page, setPage] = useState(0)
  const { data, failure } = useRead('approvals', { page, size: LINES }, { keepPrevious: true })
  const columns: readonly ListColumn<Approval>[] = [
    { header: t('approvals.request'), col: 6, span: 8, phone: 'lead', cell: ({ approvalId }) => approvalId },
    { header: t('approvals.operation'), col: 14, span: 17, cell: ({ operation }) => name('op', operation) },
    { header: t('approvals.maker'), col: 32, span: 9, cell: ({ maker }) => maker },
    { header: t('journal.amount'), col: 41, span: 19, end: true, colour: 'trq', phone: 'lead', cell: ({ amount, currency }) => moneyOf(amount, currency) },
    { header: t('journal.status'), col: 61, span: 20, colour: 'ylw', cell: ({ status }) => word(`status.${status}`) },
  ]
  return <ListPanel code="NXAPR01" title={t('menu.approvals')} columns={columns} rows={data?.items} failure={failure} keyOf={({ approvalId }) => approvalId} nameOf={({ approvalId }) => approvalId} onDisplay={({ approvalId }) => void open({ at: 'APPROVAL', approvalId })} onBack={back} empty={t('approvals.empty')} page={page} pages={pagesOf(data?.total)} onPage={setPage} />
}

/** The four batches around the business date. Option 5 shows the steps of the run, if there was one. */
export function BatchList({ open, back }: SessionControls) {
  const t = useT(session)
  const say = useT(batch)
  const words = useBatchWords()
  const { data: day, failure } = useRead('system/business-day', {})
  const { data: runs, failure: unread } = useRead('batch/runs', { size: 50 })
  const columns: readonly ListColumn<CycleStop>[] = [
    { header: t('batch.kind'), col: 6, span: 20, phone: 'lead', cell: ({ kind }) => words.kind(kind) },
    { header: t('batch.date'), col: 28, span: 18, cell: ({ businessDate }) => words.date(businessDate) },
    { header: t('journal.status'), col: 48, span: 24, colour: 'trq', phone: 'lead', cell: ({ state }) => say(`stop.${state}`) },
  ]
  const display = ({ kind, businessDate }: CycleStop) => {
    const run = runs?.items.find((item) => item.kind === kind && item.businessDate === businessDate)
    if (!run) return { text: t('batch.none'), tone: 'fail' as const }
    open({ at: 'RUN', runId: run.runId })
    return undefined
  }
  return <ListPanel code="NXBAT01" title={t('menu.batch')} columns={columns} rows={day && runs && cycleOf(day, runs.items)} failure={failure ?? unread} keyOf={({ kind }) => kind} nameOf={({ kind }) => words.kind(kind)} onDisplay={display} onBack={back} empty={t('batch.never')} />
}

export function RunSteps({ runId, back }: SessionControls & { runId: string }) {
  const t = useT(session)
  const say = useT(batch)
  const word = useT(common)
  const words = useBatchWords()
  const language = useLanguage()
  const { data, failure } = useRead('batch/runs/{runId}', { runId })
  type Step = NonNullable<typeof data>['steps'][number]
  const columns: readonly ListColumn<Step>[] = [
    { header: t('steps.no'), col: 2, span: 3, end: true, phone: 'none', cell: ({ stepNo }) => String(stepNo) },
    { header: t('steps.step'), col: 7, span: 34, phone: 'lead', cell: ({ step }) => words.step(step) },
    { header: t('journal.status'), col: 42, span: 14, colour: 'trq', phone: 'lead', cell: ({ status }) => (status === 'PENDING' || status === 'RUNNING' ? say(`status.${status}`) : word(`status.${status}`)) },
    { header: t('steps.items'), col: 57, span: 10, end: true, phone: 'named', cell: ({ itemCount }) => String(itemCount) },
    { header: t('steps.journals'), col: 69, span: 10, end: true, phone: 'named', cell: ({ journalCount }) => String(journalCount) },
  ]
  const title = data ? `${t('steps.title', { kind: words.kind(data.kind) })}, ${formatDate(data.businessDate, language)}` : t('menu.batch')
  const note = data && { text: t(`steps.message.${data.status}`), tone: data.status === 'FAILED' ? ('fail' as const) : undefined }
  return <ListPanel code="NXBAT02" title={title} columns={columns} rows={data?.steps} failure={failure} keyOf={({ stepNo }) => String(stepNo)} nameOf={({ step }) => words.step(step)} onBack={back} empty={t('batch.none')} note={note} />
}
