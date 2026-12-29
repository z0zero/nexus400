import type { BankClient } from '@/data/client'
import { navigate } from '@/lib/router'
import { transferDesk, transferEras } from '@/pages/transfer/desk'
import { prepare } from '@/ui/posting/useWork'
import { placeOf } from './advance'
import { tourStore, type TourId } from './progress'
import { makeProbe, pageOf, stepsOf, TELLER } from './steps'

/** Takes the visitor to the first step, as the person who does it. An old draft would look like work of this tour. */
export async function begin(client: BankClient, tour: TourId): Promise<void> {
  const [first] = stepsOf(tour)
  if (!first || !client.demo) return
  client.demo.actAs(first.user ?? TELLER)
  prepare(transferDesk(TELLER), {})
  transferEras().view.set((view) => ({ ...view, era: 'web' }))
  const newest = await makeProbe(client, '', '', {}).read('journals', { size: 1 })
  tourStore.set({ tour, step: first.id, status: 'RUNNING', since: newest?.items[0]?.reference ?? '', facts: {}, done: {} })
  navigate(pageOf(first, {}))
}

/** Goes on where the tour stands, as the person who does that step. */
export function resume(client: BankClient): void {
  const progress = tourStore.get()
  if (!progress || !client.demo) return
  const { step } = placeOf(progress)
  if (step.user) client.demo.actAs(step.user)
  tourStore.set({ ...progress, status: 'RUNNING' })
  navigate(pageOf(step, progress.facts))
}
