import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { useQueryState } from '@/lib/router'
import { Page, Sheet } from '@/ui/Sheet'
import { LoadingState } from '@/ui/States'
import { Tabs } from '@/ui/Tabs'
import { ENGINES, readEvidence, runOf, type Evidence } from './evidence'
import { FilesView } from './FilesView'
import { holds, runLive, useLiveProgress, useLiveResults } from './live'
import { MeasuredView } from './MeasuredView'
import { NativeView } from './NativeView'
import { ScenariosView } from './ScenariosView'
import { Unavailable } from './Unavailable'
import { useLoaded } from './useLoaded'

const VIEWS = ['scenarios', 'measured', 'native', 'files'] as const
type View = (typeof VIEWS)[number]

const VIEW_OF: Readonly<Record<View, (props: { evidence: Evidence }) => ReactNode>> = { scenarios: ScenariosView, measured: MeasuredView, native: NativeView, files: FilesView }

/** One sentence on the recorded evidence, or on the run that is going on in this tab. */
function useMessage(evidence: Evidence): Message {
  const t = useT(parity)
  const progress = useLiveProgress()
  const live = Object.values(useLiveResults())
  if (progress) return { text: t('message.running', { done: progress.done, of: progress.of }) }
  if (live.length > 0) {
    const match = live.filter((result) => result !== 'ERROR' && holds(result)).length
    return { text: t('message.live', { match, count: live.length }), tone: match === live.length ? 'ok' : 'fail' }
  }
  const verdicts = ENGINES.map((engine) => runOf(evidence, engine)?.verdict)
  const differs = verdicts.filter((verdict) => verdict === 'DIFFERS').length
  if (differs > 0) return { text: t('message.differs', { count: differs }), tone: 'fail' }
  const values = { match: verdicts.filter((verdict) => verdict === 'MATCH').length, count: ENGINES.length }
  return { text: t(runOf(evidence, 'native')?.verdict === 'MATCH' ? 'message.native' : 'message.match', values) }
}

function Views({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const [query, update] = useQueryState()
  const view = VIEWS.find((one) => one === query.view) ?? 'scenarios'
  const Shown = VIEW_OF[view]
  const busy = useLiveProgress() !== undefined
  const tried = Object.keys(useLiveResults()).length > 0
  usePageMessage(useMessage(evidence))
  usePrimaryAction(view === 'scenarios' ? { label: t(tried ? 'live.again' : 'live.run', { count: evidence.scenarios.length }), run: () => void runLive(evidence.scenarios.map(({ id }) => id)), busy } : undefined)
  return (
    <Tabs label={t('views')} tabs={VIEWS.map((id) => ({ id, label: t(`view.${id}`) }))} selected={view} onSelect={(id) => update({ view: id === 'scenarios' ? undefined : id, area: undefined })}>
      <Shown evidence={evidence} />
    </Tabs>
  )
}

export default function ParityPage() {
  const t = useT(parity)
  const { data, failed, retry } = useLoaded(readEvidence)
  return (
    <Page title={t('title')} code="NXPAR01" sub={data && t('sub', { count: data.scenarios.length })}>
      <Sheet busy={!data && !failed}>
        {data ? <Views evidence={data} /> : failed ? <Unavailable onRetry={retry} /> : <LoadingState />}
      </Sheet>
    </Page>
  )
}
