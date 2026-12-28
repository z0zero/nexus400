import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: { '@': at('./src'), '@contracts': at('../contracts') } },
  server: { host: '127.0.0.1', port: 4300, fs: { allow: [at('..')] }, proxy: { '/api': 'http://127.0.0.1:8400' } },
  build: { target: 'es2023', sourcemap: false },
  test: { environment: 'jsdom', testTimeout: 20_000, setupFiles: ['test/support/setup.ts'], include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'], exclude: ['test/parity/**', 'node_modules/**'] },
})
