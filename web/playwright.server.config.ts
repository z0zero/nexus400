import { defineConfig } from '@playwright/test'
import type { Look } from './e2e/support'
import { WEB } from './e2e-server/stack'

/**
 * The pages against the running stack of compose.yaml: nginx, the server and PostgreSQL.
 * All tests share one bank, so they run one after the other and each one starts with a reset.
 */
export default defineConfig<Look>({
  testDir: './e2e-server',
  outputDir: './test-results/e2e-server',
  globalSetup: './e2e-server/setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-server-report.json' }]],
  use: { baseURL: WEB, trace: 'off', video: 'off', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'contract', testMatch: 'contract.spec.ts' },
    { name: 'server-desktop', testIgnore: 'contract.spec.ts', use: { viewport: { width: 1440, height: 900 }, colorScheme: 'light', language: 'en' } },
    { name: 'server-phone', testIgnore: 'contract.spec.ts', use: { viewport: { width: 390, height: 844 }, colorScheme: 'dark', language: 'id', hasTouch: true } },
  ],
})
