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
