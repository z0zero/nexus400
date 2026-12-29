import { defineConfig } from '@playwright/test'
import type { Look } from './e2e/support'

const PORT = Number(process.env.E2E_PORT ?? 4420)

/** Tests of the built static site, served with the headers and the 404 page a deployment would have. */
export default defineConfig<Look>({
  testDir: './e2e',
  // Not named like the other tests, which run on a build without the worker and without the headers.
  testMatch: 'site.check.ts',
  outputDir: './test-results/site',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 2,
  timeout: 60_000,
  expect: { timeout: 7_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/site-report.json' }]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'off', video: 'off', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'site-desktop', use: { viewport: { width: 1440, height: 900 }, colorScheme: 'light', language: 'en' } },
    { name: 'site-phone', use: { viewport: { width: 390, height: 844 }, colorScheme: 'dark', language: 'id', hasTouch: true } },
  ],
  webServer: { command: `npm run build:site && node ../tools/site/serve.mjs --port ${PORT}`, url: `http://127.0.0.1:${PORT}`, reuseExistingServer: false, timeout: 120_000 },
})
