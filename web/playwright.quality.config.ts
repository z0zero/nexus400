import { defineConfig, type PlaywrightTestConfig } from '@playwright/test'
import base from './playwright.config'
import type { Look } from './e2e/support'

type Project = NonNullable<PlaywrightTestConfig<Look>['projects']>[number]

/**
 * The complete visual and accessibility run. Every state that a browser test inspects, and every route, is shown at 320, 390, 768,
 * 1280 and 1440 pixels in both themes, once per language. It takes a good part of an hour, so npm run e2e leaves it out.
 */
const languages: Project[] = (['en', 'id'] as const).flatMap((language): Project[] => [
  // widths and print check a layout themselves. visual compares stored pictures and has a run of its own.
  { name: `states-${language}`, testIgnore: ['quality/**', 'widths.spec.ts', 'print.spec.ts'], use: { language, everyLook: true } },
  { name: `routes-${language}`, testMatch: ['quality/routes.spec.ts', 'quality/modes.spec.ts', 'quality/keyboard.spec.ts'], use: { language, everyLook: true } },
])

export default defineConfig<Look>({
  ...base,
  outputDir: './test-results/quality-run',
  // One story shows up to twenty states in ten looks each.
  timeout: 900_000,
  workers: Number(process.env.QUALITY_WORKERS ?? 2),
  reporter: [['line'], ['./e2e/quality/reporter.ts']],
  use: { ...base.use, viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
  projects: languages,
})
