import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import type { Look } from './e2e/support'

/** Compares a few screens that rarely change with the pictures in e2e/quality/pictures. See e2e/quality/README.md. */
export default defineConfig<Look>({
  ...base,
  testDir: './e2e/quality',
  testMatch: 'visual.spec.ts',
  outputDir: './test-results/visual',
  snapshotPathTemplate: '{testDir}/pictures/{arg}-{projectName}{ext}',
  reporter: [['list']],
  expect: {
    ...base.expect,
    toHaveScreenshot: {
      // The fonts come with the pages, but every machine smooths the edges of letters in its own way. A letter that moves by a
      // pixel changes more than this, a different edge does not.
      threshold: 0.25,
      maxDiffPixelRatio: 0.005,
      animations: 'disabled',
    },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 }, colorScheme: 'light', language: 'en' } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, colorScheme: 'dark', language: 'id', hasTouch: true } },
  ],
})
