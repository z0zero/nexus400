import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
/** A project of its own, so that a run neither meets nor removes a sandbox that somebody works with. */
const PROJECT = process.env.E2E_COMPOSE_PROJECT ?? 'nexus400-e2e'
export const PASSWORD = process.env.NEXUS_DEMO_PASSWORD ?? 'nexus400-sandbox'
export const WEB = `http://127.0.0.1:${process.env.E2E_PORT ?? 4420}`

/** Port 0 lets the system choose. Only the pages need a known one. */
const environment = { ...process.env, NEXUS_WEB_HOST_PORT: process.env.E2E_PORT ?? '4420', NEXUS_SERVER_HOST_PORT: '0', NEXUS_MANAGEMENT_HOST_PORT: '0', NEXUS_DB_HOST_PORT: '0' }

export const compose = (...command: string[]): string =>
  execFileSync('docker', ['compose', '--progress', 'quiet', '--project-name', PROJECT, ...command], { cwd: ROOT, env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()

export const isThere = (): boolean => compose('ps', '--all', '--quiet') !== ''
export const start = (...services: string[]): string => compose('up', '--detach', '--wait', '--no-build', ...services)

/** Asks the database again and again until the answer is no longer empty. */
export async function sqlUntil(statement: string): Promise<string> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const answer = sql(statement)
    if (answer !== '') return answer
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`No answer to: ${statement}`)
}

/** One statement as the administrator of the database, who may also end sessions and change settings. */
export const sql = (statement: string): string =>
  compose('exec', '--no-TTY', '--env', 'PGOPTIONS=-csearch_path=nexus', 'database', 'psql', '--username', 'postgres', '--dbname', 'nexus400', '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1', '--command', statement)
