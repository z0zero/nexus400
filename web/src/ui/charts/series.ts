/** Series colours follow the entity. A channel keeps its colour in every chart and under every filter. */
const CHANNEL_SLOT: Record<string, number> = { TELLER: 1, '5250': 6, ATM: 2, MOBILE: 3, WEB: 4, RAIL: 5, BATCH: 6 }

export const seriesColour = (slot: number): string => `var(--series-${Math.min(Math.max(slot, 1), 6)})`
export const channelColour = (channel: string): string => seriesColour(CHANNEL_SLOT[channel] ?? 6)

/** Rounds an axis maximum up to 1, 2, 2.5 or 5 times a power of ten. */
export function niceMaximum(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].map((step) => step * power).find((step) => step >= value) ?? value
}
