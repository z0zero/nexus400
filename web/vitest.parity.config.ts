import { mergeConfig } from 'vitest/config'
import base from './vite.config.ts'

export default mergeConfig(base, { test: { environment: 'node', include: ['test/parity/**/*.test.ts'], exclude: ['node_modules/**'] } })
