import type { DataOf, Schemas } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'

type Run = Pick<DataOf<'batch/runs/{runId}'>, 'kind' | 'businessDate' | 'steps'>

/** The batches that reconcile, in the only order they can run on one date. Each keeps one reconciliation, because a failed step keeps none. */
const ORDER = ['EOD', 'EOM', 'EOY']
const NAMED = 'BATCH'

/** What the reconciliation of a batch found. The step itself only counts its checks. */
export function useBatchChecks({ kind, businessDate, steps }: Run): readonly Schemas['ReconCheck'][] | undefined {
  const { can } = useSession()
  const done = steps.some(({ step, status }) => step === 'RECONCILE' && status === 'COMPLETED')
  const { data } = useRead('recon/runs', { size: 200 }, { when: done && can('recon:read') })
  // Beyond the page that was read, the first batch of the date could be missing and the others would move up.
  if (!data || (data.total > data.items.length && data.items.at(-1)?.businessDate === businessDate)) return undefined
  const oldestFirst = data.items.filter((run) => run.triggeredBy === NAMED && run.businessDate === businessDate).reverse()
  return oldestFirst[ORDER.indexOf(kind)]?.checks
}
