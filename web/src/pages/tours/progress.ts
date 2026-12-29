import { persistentStore } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'

export const TOUR_IDS = ['quick', 'banking', 'engineering', 'ibmi'] as const
export type TourId = (typeof TOUR_IDS)[number]

export const isTourId = (value: unknown): value is TourId => TOUR_IDS.includes(value as TourId)

/** What a tour found out on its way, for example the reference of the transfer the visitor posted. */
export type Facts = Readonly<Record<string, string>>

export interface Progress {
  tour: TourId
  /** The step in work. Steps are kept by name, because a later version may add one. */
  step: string
  status: 'RUNNING' | 'PAUSED' | 'FINISHED'
  /** The last journal before the tour began. Only what came after it counts as done. */
  since: string
  facts: Facts
  done: Readonly<Record<string, 'DONE' | 'SKIPPED'>>
}

const isWords = (value: unknown): value is Record<string, string> => typeof value === 'object' && value !== null && Object.values(value).every((word) => typeof word === 'string')
const isProgress = (value: unknown): value is Progress | null => {
  if (value === null) return true
  const { tour, step, status, since, facts, done } = value as Progress
  return isTourId(tour) && typeof step === 'string' && ['RUNNING', 'PAUSED', 'FINISHED'].includes(status) && typeof since === 'string' && isWords(facts) && isWords(done)
}

/** The tour of this tab, under way, paused or finished. It lives and ends with the sandbox, because its steps name journals of it. */
export const tourStore = persistentStore<Progress | null>(workspaceSlot('tour', isProgress), null)
onWorkspaceReset(() => tourStore.set(null))
