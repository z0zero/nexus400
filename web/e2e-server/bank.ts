import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import type { BankClient, FaultPoint } from '../src/data/client'
import type { CommandChannel, CommandResult, Operation, Payload, PayloadOf, Schemas } from '../src/data/contract'
import { PASSWORD, compose } from './stack'

/** Vite resolves the catalogue files the way it does for the application. Node alone would refuse them. */
const resolve = { alias: { '@contracts': fileURLToPath(new URL('../../contracts', import.meta.url)), '@': fileURLToPath(new URL('../src', import.meta.url)) } }
export const load = async <Module>(path: string): Promise<Module> => (await runnerImport<Module>(path, { resolve })).module

const clients = load<typeof import('../src/data/http-client')>('./src/data/http-client.ts')
const signedIn = new Map<string, Promise<BankClient>>()
let address: string | undefined

/** Past the pages, because their limit of sign-in attempts is for people. */
export const server = (): string => (address ??= `http://${compose('port', 'server', '8080')}`)

async function signIn(userId: string): Promise<BankClient> {
  const client = (await clients).createHttpClient({ baseUrl: server(), isOnline: () => true })
  await client.login!.signIn(userId, PASSWORD)
  return client
}

/** Forgets every session, because a new server accepts none of the old ones and may listen on another port. */
export function forgetSessions(nextAddress?: string): void {
  signedIn.clear()
  address = nextAddress
}

/** The client of the web pages, signed in as one member of staff without a browser. */
export function as(userId: string): Promise<BankClient> {
  if (!signedIn.has(userId)) signedIn.set(userId, signIn(userId))
  return signedIn.get(userId)!
}

let count = 0

export async function send(userId: string, operation: Operation, payload: Payload, { requestKey = `e2e-${process.pid}-${++count}`, channel = 'TELLER' as CommandChannel } = {}): Promise<CommandResult> {
  const outcome = await (await as(userId)).command(operation, payload as PayloadOf<Operation>, { requestKey, channel })
  if (outcome.kind !== 'RESULT') throw new Error(`${operation} as ${userId}: ${outcome.kind}`)
  return outcome.result
}

/** Sends a command that has to succeed. */
export async function must(userId: string, operation: Operation, payload: Payload, options?: Parameters<typeof send>[3]): Promise<CommandResult> {
  const result = await send(userId, operation, payload, options)
  if (result.error) throw new Error(`${operation} as ${userId}: ${result.error.symbol}, ${result.error.detail ?? ''}`)
  return result
}

/** For the two sandbox controls that no page has. */
async function control(path: string, body: object): Promise<void> {
  const login = await fetch(`${server()}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: 'ADMIN01', password: PASSWORD }) })
  const { token } = (await login.json()) as { token: string }
  const answer = await fetch(`${server()}/api/v1/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`)
}

export const reset = (seedOverrides?: Schemas['SeedOverrides']): Promise<void> => control('sandbox/reset', { seed: 'core', ...(seedOverrides && { seedOverrides }) } satisfies Schemas['SandboxResetRequest'])
export const setFault = (point: FaultPoint, remaining = 1): Promise<void> => control('sandbox/faults', { point, remaining })
