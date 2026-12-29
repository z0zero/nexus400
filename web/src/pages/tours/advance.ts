import { parseLocation } from '@/lib/router'
import type { Facts, Progress } from './progress'
import { pageOf, stepsOf, type Step } from './steps'

export interface Place {
  steps: readonly Step[]
  index: number
  step: Step
}

/** Where a tour stands. A step that no longer exists starts it over. */
export function placeOf({ tour, step }: Progress): Place {
  const steps = stepsOf(tour)
  const index = Math.max(0, steps.findIndex(({ id }) => id === step))
  return { steps, index, step: steps[index]! }
}

/** True when the last step was done by its work. The visitor looks at the result and then finishes the tour. */
export const isOver = (progress: Progress): boolean => progress.done[progress.step] !== undefined

/** Who is at work, and on which page. */
export interface Whereabouts {
  path: string
  userId: string | undefined
}

export const isElsewhere = (step: Step, facts: Facts, { path }: Whereabouts): boolean => parseLocation(pageOf(step, facts)).path !== path
export const isStranger = (step: Step, { userId }: Whereabouts): boolean => step.user !== undefined && step.user !== userId

/** The controls of the step in work. Other pages have a command in the same place, so there are none before the right person is on the right page. */
export function targetsOf(progress: Progress, where: Whereabouts): readonly string[] {
  const { step } = placeOf(progress)
  return isOver(progress) || isStranger(step, where) || isElsewhere(step, progress.facts, where) ? [] : (step.target ?? [])
}

/** Closes the current step and finds the next one that can be done with the facts so far. After the last one the tour stays where it is. */
export function advance(progress: Progress, mark: 'DONE' | 'SKIPPED', found: Facts = {}): Progress {
  const { steps, index, step } = placeOf(progress)
  const facts = { ...progress.facts, ...found }
  const done: Record<string, 'DONE' | 'SKIPPED'> = { ...progress.done, [step.id]: mark }
  for (const next of steps.slice(index + 1)) {
    if (!next.needs || facts[next.needs]) return { ...progress, facts, done, step: next.id }
    done[next.id] = 'SKIPPED'
  }
  return { ...progress, facts, done }
}
