/** Series colours follow the entity. A channel keeps its colour in every chart and under every filter. */
const CHANNEL_SLOT: Record<string, number> = { TELLER: 1, '5250': 6, ATM: 2, MOBILE: 3, WEB: 4, RAIL: 5 }

export const seriesColour = (slot: number): string => `var(--series-${Math.min(Math.max(slot, 1), 6)})`
/** Batch postings come from the bank itself, not through a channel, so they are grey. */
export const channelColour = (channel: string): string => (CHANNEL_SLOT[channel] ? seriesColour(CHANNEL_SLOT[channel]) : 'var(--neutral)')

/** Rounds an axis maximum up to an even step, so that the middle line of a count is a whole number too. */
export function niceMaximum(value: number): number {
  if (value <= 0) return 2
  const power = 10 ** Math.floor(Math.log10(value))
  return [2, 4, 6, 8, 10, 20].map((step) => step * power).find((step) => step >= value) ?? value
}

export interface Axis {
  low: number
  high: number
  ticks: readonly number[]
}

/** Amounts are read from zero. */
export function axisFromZero(values: readonly number[]): Axis {
  const high = niceMaximum(Math.max(...values, 0))
  return { low: 0, high, ticks: [0, high / 2, high] }
}

/** A price moves within a narrow band. Its axis starts near the lowest value, and the page has to say so. */
export function axisAround(values: readonly number[]): Axis {
  const [lowest, highest] = [Math.min(...values), Math.max(...values)]
  const span = highest - lowest || Math.abs(highest) || 1
  const power = 10 ** Math.floor(Math.log10(span / 3))
  const step = [1, 2, 5, 10].map((part) => part * power).find((size) => size >= span / 3) ?? span
  const [low, high] = [Math.floor(lowest / step) * step, Math.ceil(highest / step) * step]
  return { low, high, ticks: Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => low + index * step) }
}
