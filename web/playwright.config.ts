import { defineConfig, type PlaywrightTestConfig } from '@playwright/test'
import type { Look } from './e2e/support'

const PORT = Number(process.env.E2E_PORT ?? 4410)
const WIDTHS = [320, 390, 768, 1440] as const
const THEMES = ['light', 'dark'] as const
const LANGUAGES = ['en', 'id'] as const
const heightOf = (width: number) => (width < 720 ? 844 : width < 1000 ? 1024 : 900)

type Project = NonNullable<PlaywrightTestConfig<Look>['projects']>[number]

/** Every width in both themes and both languages. Names read like '390-dark-id', so one can be picked with --project. */
const looks: Project[] = WIDTHS.flatMap((width) =>
  THEMES.flatMap((theme) =>
    LANGUAGES.map((language): Project => ({
      name: `${width}-${theme}-${language}`,
      testMatch: 'slice.spec.ts',
      use: { viewport: { width, height: heightOf(width) }, colorScheme: theme, language },
    })),
  ),
)

export default defineConfig<Look>({
  testDir: './e2e',
  // Emptied by every run, so it must not hold the output of the other test suites.
  outputDir: './test-results/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 2 : 3,
  timeout: 60_000,
  expect: { timeout: 7_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-report.json' }]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'off', video: 'off', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    ...looks,
    { name: 'desktop', testIgnore: ['slice.spec.ts', 'quality/**'], use: { viewport: { width: 1440, height: 900 }, colorScheme: 'light', language: 'en' } },
    { name: 'phone', testIgnore: ['slice.spec.ts', 'quality/**'], use: { viewport: { width: 390, height: 844 }, colorScheme: 'dark', language: 'id', hasTouch: true } },
  ],
  webServer: { command: `npx vite build --outDir node_modules/.cache/e2e && npx vite preview --outDir node_modules/.cache/e2e --host 127.0.0.1 --port ${PORT} --strictPort`, url: `http://127.0.0.1:${PORT}`, reuseExistingServer: false, timeout: 60_000 },
})
