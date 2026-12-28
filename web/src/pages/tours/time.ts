import type { Language } from '@/i18n/core'
import { MENU } from '@/app/routes'
import type { TourId } from './progress'
import measures from './times.json'

/** What a step takes, counted from its texts and its work. The test that counts it also writes the file. */
export interface Measure {
  id: string
  words: Readonly<Record<Language, number>>
  clicks: number
  fields: number
  lines: number
  /** Only sent to visitors once this page is finished. */
  route?: string
}

/** Assumptions, shown beside every total. */
export const RATES = { wordsPerMinute: 200, click: 4, field: 8, line: 3, look: 4 } as const

/** Pages of other areas join a tour when they appear in the menu. */
export const isReady = (route: string): boolean => MENU.some((entry) => entry.route.path === route)

export const measuresOf = (tour: TourId): readonly Measure[] => (measures[tour] as readonly Measure[]).filter(({ route }) => !route || isReady(route))

export interface Time {
  words: number
  clicks: number
  fields: number
  lines: number
  /** Steps, because every step first has to find its place on the page. */
  steps: number
  seconds: number
  /** Rounded up, so that nobody is promised less than it takes. */
  minutes: number
}

export function timeOf(steps: readonly Measure[], language: Language): Time {
  const sum = (part: (step: Measure) => number) => steps.reduce((total, step) => total + part(step), 0)
  const words = sum((step) => step.words[language])
  const [clicks, fields, lines] = [sum((step) => step.clicks), sum((step) => step.fields), sum((step) => step.lines)]
  const seconds = Math.round((words * 60) / RATES.wordsPerMinute) + clicks * RATES.click + fields * RATES.field + lines * RATES.line + steps.length * RATES.look
  return { words, clicks, fields, lines, steps: steps.length, seconds, minutes: Math.ceil(seconds / 60) }
}
