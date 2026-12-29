#!/usr/bin/env node
/**
 * Writes the table of the data profiles in docs/setup.md from evidence/data.
 *
 * Usage: node tools/docs/data-cost.mjs [--check]
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { keepBlock } from './block.mjs'

const PROFILES = ['demo', 'small', 'medium', 'large', 'stress']
const at = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))

const whole = (number) => number.toLocaleString('en-US')
const megabytes = (bytes) => `${(bytes / 1e6).toLocaleString('en-US', { maximumFractionDigits: bytes < 1e7 ? 1 : 0 })} MB`
const seconds = (number) => `${number.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`

const ROWS = [
  ['Customers', ({ size }) => whole(size.customers)],
  ['Accounts', ({ size }) => whole(size.accounts)],
  ['Financial transactions', ({ size }) => whole(size.transactions)],
  ['Generate the files', ({ measured }) => seconds(measured['generate first'].seconds)],
  ['Size of the files', ({ measured }) => megabytes(measured.csvBytes)],
  ['Verify the files', ({ measured }) => seconds(measured.verify.seconds)],
  ['Load into PostgreSQL', ({ measured }) => seconds(Object.values(measured.load.seconds).reduce((sum, part) => sum + part, 0))],
  ['Size of the database', ({ measured }) => megabytes(measured.load.databaseBytes)],
  ['Peak memory of the database', ({ measured }) => `${whole(measured.databasePeakMiB)} MiB`],
  ['Recorded', ({ finishedAt, commit }) => `${finishedAt.slice(0, 10)}, commit \`${commit.slice(0, 7)}\``],
]

/** One column per profile that has a file. A profile that was not measured gets no invented numbers. */
export function costTable(profiles) {
  const row = (cells) => `| ${cells.join(' | ')} |`
  return [row(['', ...profiles.map(({ profile }) => `\`${profile}\``)]), row(['---', ...profiles.map(() => '---:')]), ...ROWS.map(([name, value]) => row([name, ...profiles.map(value)]))].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = PROFILES.map((name) => at(`evidence/data/${name}.json`)).filter(existsSync)
  keepBlock('docs/setup.md', 'data', costTable(files.map((file) => JSON.parse(readFileSync(file, 'utf8')))), process.argv.includes('--check'))
}
