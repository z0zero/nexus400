import type { CDPSession, Page } from '@playwright/test'

export const WIDTHS = [320, 390, 768, 1280, 1440] as const
export const THEMES = ['light', 'dark'] as const
export const LANGUAGES = ['en', 'id'] as const

export interface View {
  width: number
  theme: (typeof THEMES)[number]
}

/** A tablet and a phone are used with a finger, so their controls are larger. */
export const isTouch = (width: number): boolean => width <= 768
export const heightOf = (width: number): number => (width < 720 ? 844 : width < 1000 ? 1024 : 900)

/** Order matters for speed: a change of theme does not lay the page out again. */
export const VIEWS: readonly View[] = WIDTHS.flatMap((width) => THEMES.map((theme) => ({ width, theme })))

/** The browser forgets the emulated finger when the session that asked for it ends. */
const sessions = new WeakMap<Page, Promise<CDPSession>>()

/** Turns the open page into another window, with its state, its dialog and its drafts. */
export async function wear(page: Page, { width, theme }: View, height = heightOf(width)): Promise<void> {
  if (!sessions.has(page)) sessions.set(page, page.context().newCDPSession(page))
  await (await sessions.get(page)!).send('Emulation.setTouchEmulationEnabled', { enabled: isTouch(width), maxTouchPoints: 5 })
  await page.setViewportSize({ width, height })
  await page.emulateMedia({ colorScheme: theme })
  await settle(page)
}

/** Two frames: one for the media queries of the components, one for the layout that follows. */
export const settle = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
