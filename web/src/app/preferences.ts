import { persistentStore, useStore } from '@/lib/store'

export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]
export const DENSITIES = ['compact', 'comfortable'] as const
export type Density = (typeof DENSITIES)[number]

export const themeStore = persistentStore<Theme>({ key: 'nexus400.theme', version: 1, area: 'local', accepts: (value): value is Theme => THEMES.includes(value as Theme) }, 'system')
export const densityStore = persistentStore<Density>({ key: 'nexus400.density', version: 1, area: 'local', accepts: (value): value is Density => DENSITIES.includes(value as Density) }, 'compact')

export const useTheme = () => useStore(themeStore)
export const useDensity = () => useStore(densityStore)

/** 'system' leaves the choice to color-scheme, so the page follows the device without a script. */
export function applyPreferences(): void {
  const { dataset } = document.documentElement
  const theme = themeStore.get()
  if (theme === 'system') delete dataset.theme
  else dataset.theme = theme
  dataset.density = densityStore.get()
}
