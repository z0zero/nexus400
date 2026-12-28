import { defineConfig } from 'vitest/config'
import base from './vite.config.ts'

// Built by hand: mergeConfig concatenates include and exclude, which would run the unit tests and skip parity.
export default defineConfig({
  ...base,
  test: { environment: 'node', include: ['test/parity/**/*.test.ts'], exclude: ['node_modules/**'], passWithNoTests: false },
})
