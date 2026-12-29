import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { notices } from './vite.notices.ts'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react(), notices()],
  resolve: { alias: { '@': at('./src'), '@contracts': at('../contracts') } },
  server: { host: '127.0.0.1', port: 4300, fs: { allow: [at('..')] }, proxy: { '/api': `http://127.0.0.1:${process.env.NEXUS_SERVER_HOST_PORT ?? 8080}` } },
  build: { target: 'es2023', sourcemap: false },
  test: { environment: 'jsdom', setupFiles: ['test/support/setup.ts'], include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'], exclude: ['test/parity/**', 'node_modules/**'] },
})
