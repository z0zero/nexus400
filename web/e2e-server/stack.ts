import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
/** A project of its own, so that a run neither meets nor removes a sandbox that somebody works with. */
const PROJECT = process.env.E2E_COMPOSE_PROJECT ?? 'nexus400-e2e'
export const PASSWORD = process.env.NEXUS_DEMO_PASSWORD ?? 'nexus400-sandbox'
export const WEB = `http://127.0.0.1:${process.env.E2E_PORT ?? 4420}`

/** Port 0 lets the system choose. Only the pages need a known one. */
const environment = { ...process.env, NEXUS_WEB_HOST_PORT: process.env.E2E_PORT ?? '4420', NEXUS_SERVER_HOST_PORT: '0', NEXUS_MANAGEMENT_HOST_PORT: '0', NEXUS_DB_HOST_PORT: '0' }

const project = ['compose', '--progress', 'quiet', '--project-name', PROJECT]
export const compose = (...command: string[]): string =>
  execFileSync('docker', [...project, ...command], { cwd: ROOT, env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()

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

const psql = (...input: string[]): string[] => ['exec', '--no-TTY', '--env', 'PGOPTIONS=-csearch_path=nexus', 'database', 'psql', '--username', 'postgres', '--dbname', 'nexus400', '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1', ...input]

/** One statement as the administrator of the database, who may also end sessions and change settings. */
export const sql = (statement: string): string => compose(...psql('--command', statement))

/** Runs a statement that takes a lock, and keeps its transaction open until the lock is released. */
export function holdLock(statement: string): { held: Promise<void>; release: () => Promise<void> } {
  const session = spawn('docker', [...project, ...psql('--file', '-')], { cwd: ROOT, env: environment, stdio: ['pipe', 'pipe', 'inherit'] })
  session.stdin.write(`begin;\n${statement};\n`)
  const held = new Promise<void>((resolve) => session.stdout.once('data', () => resolve()))
  const release = () => new Promise<void>((resolve) => session.once('close', () => resolve()).stdin.end('rollback;\n'))
  return { held, release }
}

/** Lets a server with other settings answer behind the pages. Gives back what puts the usual one in its place again. */
export async function replaceServer(settings: Readonly<Record<string, string>>): Promise<() => void> {
  compose('stop', 'server')
  const id = compose('run', '--detach', '--no-deps', '--use-aliases', ...Object.entries(settings).flatMap(([name, value]) => ['--env', `${name}=${value}`]), 'server').split('\n').at(-1)!
  const back = () => {
    execFileSync('docker', ['rm', '--force', '--volumes', id], { stdio: 'ignore' })
    start('server')
  }
  for (let attempt = 0; attempt < 120; attempt += 1) {
    // Only an engine names itself. Until then nginx answers alone.
    if (await fetch(`${WEB}/api/v1/auth/me`).then((answer) => answer.headers.has('X-Nexus-Execution-Mode'), () => false)) return back
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  back()
  throw new Error('The other server did not start')
}
