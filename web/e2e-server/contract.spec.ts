import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { BankClient } from '../src/data/client'
import type { CommandChannel, CommandResult, Operation, Payload, PayloadOf, Resource } from '../src/data/contract'
import type { Scenario } from '../src/engine/scenario'
import { differences, type Difference } from '../src/pages/parity/compare'
import { as, load, reset, setFault } from './bank'

/**
 * The client of the pages takes the scenarios of the contract to the server and to the simulation, and then every query of the
 * contract reads both banks. What a page shows must not depend on which of the two answers.
 */
const folder = fileURLToPath(new URL('../../contracts/fixtures/scenarios/', import.meta.url))
const scenarios = readdirSync(folder).map((file) => JSON.parse(readFileSync(folder + file, 'utf8')) as Scenario)
const engines = load<typeof import('../src/engine')>('./src/engine/index.ts')
const clients = load<typeof import('../src/data/sim-client')>('./src/data/sim-client.ts')

type Json = Parameters<typeof differences>[0]
type Item = Record<string, unknown>

/**
 * What two engines may say differently, by the contract or because it leaves it open: the clock, measurements and counts of technical
 * work, the wording of texts, and the field that an error points at. Amounts, balances, states, references, totals and refusals are not on this list.
 */
const OWN_WORDS = new Set([
  ...['correlationId', 'executionMode', 'attempts', 'attemptCount', 'itemCount', 'durationMs', 'executionMs', 'digest', 'previousDigest', 'events'],
  ...['detail', 'narrative', 'summary', 'adapterMessage', 'resolutionNote', 'decisionReason', 'field', 'email', 'phone'],
])
const isMoment = (key: string) => key === 'at' || /[a-z]At$/.test(key)
const isNothing = (value: unknown) => (value as Item | null)?.amount === '0.00' || ((value as Item | null)?.netResult === '0.00' && JSON.stringify(value).includes('"income":[],"expense":[]'))

/** The contract gives no order for rights and roles, nor for one amount per currency, and one engine leaves out the currencies without an amount. */
function canonical(key: string, list: unknown[]): unknown[] {
  if (key === 'permissions' || key === 'approverRoles') return [...list].sort()
  const rows = key === 'deposits' || key === 'sections' ? list.filter((row) => !isNothing(row)) : list
  const currencies = rows.map((row) => (row as Item | null)?.currency)
  if (currencies.some((currency) => typeof currency !== 'string') || new Set(currencies).size < currencies.length) return rows
  return [...rows].sort((left, right) => String((left as Item).currency).localeCompare(String((right as Item).currency)))
}

/** A field without a value and a missing one say the same. */
const common = (value: unknown): Json =>
  JSON.parse(
    JSON.stringify(value ?? null, (key, inner: unknown) => {
      if (inner === null || OWN_WORDS.has(key)) return undefined
      if (isMoment(key)) return 'a moment'
      if (key === 'value' && typeof inner === 'string') return inner.replace(/\.0+$/, '')
      return Array.isArray(inner) ? canonical(key, inner) : inner
    }),
  ) as Json
/** The simulation may add details that the contract does not list. The pages cannot read them, because their types leave them out. */
const listed = (result: Item | null | undefined, answered: Item | null | undefined) => result && answered && Object.fromEntries(Object.entries(result).filter(([name]) => name in answered))

/** Numbers may skip after a rollback, so from then on the two banks name their journals and runs differently. */
const rollsBack = ({ steps }: Scenario) => steps.some(({ fault, payload, operation, expect: { status } }) => fault !== undefined || payload.failAtStep !== undefined || (operation === 'BATCH_RUN' && status === 'REJECTED'))
const NUMBERS = new Set(['reference', 'reversalOf', 'runId', 'reconId', 'approvalId', 'holdId', 'orderId'])
const withoutNumbers = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, inner: unknown) => (NUMBERS.has(key) ? undefined : inner)))
/** One engine dates the start of a day by the day that ends, the other by the day that begins. The contract does not say which. */
const isStartOfDay = ({ operation, payload }: { operation: string; payload: Payload }) => operation === 'BATCH_RUN' && payload.kind === 'SOD'

async function simulation(scenario?: Scenario): Promise<{ as: (userId: string) => BankClient; setFault: NonNullable<BankClient['demo']>['setFault'] }> {
  const engine = (await engines).SimulationEngine.fromCoreSeed({ seedOverrides: scenario?.seedOverrides })
  const client = (await clients).createSimClient(engine, { keep: false })
  return {
    as: (userId) => {
      client.demo!.actAs(userId)
      return client
    },
    setFault: client.demo!.setFault,
  }
}

const PLACEHOLDER = /\$\{([^.}]+)\.([^}]+)\}/g
/** Replaces ${step.reference} and the like with what this bank answered. */
const filled = (payload: Payload, results: Map<string, CommandResult>): Payload =>
  JSON.parse(JSON.stringify(payload).replace(PLACEHOLDER, (_, step: string, path: string) => String(path.split('.').reduce<unknown>((value, part) => (value as Item)[part], results.get(step))))) as Payload

test('sends every operation of the contract', () => {
  expect(new Set(scenarios.flatMap(({ steps }) => steps.map(({ operation }) => operation))).size).toBe(41)
})

for (const scenario of scenarios) {
  test(scenario.id, async () => {
    test.setTimeout(300_000)
    await reset(scenario.seedOverrides)
    const sim = await simulation(scenario)
    /** "expected" is what the server said, "actual" what the simulation said. */
    const found: Difference[] = []
    const answers = [new Map<string, CommandResult>(), new Map<string, CommandResult>()] as const
    for (const step of scenario.steps) {
      if (step.requestKey === null) continue // the client always sends a key
      for (let turn = 1; turn <= (step.repeat ?? 1); turn += 1) {
        const requestKey = step.distinctKeys ? `${step.requestKey}-${turn}` : step.requestKey
        const send = (client: BankClient, results: Map<string, CommandResult>) => client.command(step.operation as Operation, filled(step.payload, results) as PayloadOf<Operation>, { requestKey, channel: step.channel as CommandChannel })
        if (step.fault) {
          await setFault(step.fault)
          sim.setFault(step.fault)
        }
        const [real, simulated] = [await send(await as(step.actor), answers[0]), await send(sim.as(step.actor), answers[1])]
        if (step.fault) sim.setFault(null)
        const say = (outcome: typeof real) => {
          if (outcome.kind !== 'RESULT') return outcome
          const { businessDate, ...said } = { ...outcome.result, result: listed(outcome.result.result, real.kind === 'RESULT' ? real.result.result : undefined) }
          const answer = isStartOfDay(step) ? said : { ...said, businessDate }
          return common(rollsBack(scenario) ? withoutNumbers(answer) : answer)
        }
        found.push(...differences(say(real) as Json, say(simulated) as Json, step.id))
        if (real.kind === 'RESULT') answers[0].set(step.id, real.result)
        if (simulated.kind === 'RESULT') answers[1].set(step.id, simulated.result)
      }
    }
    if (!rollsBack(scenario)) found.push(...(await queriesDiffer(sim, scenario.seedOverrides !== undefined)))
    expect(found.slice(0, 40), `${found.length} differences`).toEqual([])
  })
}

const seen = new Set<Resource>()

/** An audit record of a start of day, see above. */
const withoutStartOfDay = (page: Item): Item => ({ ...page, items: (page.items as Item[] | undefined)?.map(({ businessDate, ...record }) => (record.operation === 'BATCH_RUN' ? record : { ...record, businessDate })) })
/** One engine keeps a row for a ledger account that went back to zero, the other does not. So one page of them reaches further back. */
const withBalance = (page: Item): Item => ({ items: (page.items as Item[] | undefined)?.filter(({ closingBalance }) => closingBalance !== '0.00').slice(0, 100) })

/** Reads every query of the contract, details by the keys that its list gave, as a user who may read it. */
async function queriesDiffer(sim: Awaited<ReturnType<typeof simulation>>, movedDate: boolean): Promise<Difference[]> {
  const found: Difference[] = []
  async function read(userId: string, resource: Resource, params: Item = {}): Promise<Item> {
    seen.add(resource)
    const ask = async (client: BankClient) => client.read(resource, params as never).then((data) => data as unknown as Item, (error: { kind?: string; symbol?: string }) => ({ refused: error.kind ?? String(error), symbol: error.symbol }) as Item)
    const [real, simulated] = [await ask(await as(userId)), await ask(sim.as(userId))]
    const say = resource === 'audit' ? withoutStartOfDay : resource === 'gl/snapshots' ? withBalance : (data: Item) => data
    found.push(...differences(common(say(real)), common(say(simulated)), `${userId} ${resource} ${JSON.stringify(params)}`))
    return simulated
  }
  const items = async (userId: string, resource: Resource, params: Item = {}) => {
    const all = (await read(userId, resource, { ...params, size: 200 })) as { items?: Item[]; total?: number }
    // The second of the shortest pages, so that both banks cut a list at the same place.
    if ((all.total ?? 0) > 2) await read(userId, resource, { ...params, page: 2, size: 2 })
    return all.items ?? []
  }

  for (const user of ['TELLER01', 'AUDITOR01', 'ADMIN01', 'SVCCHNL']) await read(user, 'auth/me')
  await read('TELLER01', 'system/business-day')
  for (const [user, params] of [['TELLER01', {}], ['HEADTLR21', { days: 5 }], ['AUDITOR01', { branch: '002' }]] as const) await read(user, 'overview', params)

  for (const { cifNo } of await items('CSR01', 'customers')) {
    await read('CSR01', 'customers/{cifNo}', { cifNo })
    await items('CSR01', 'customers/{cifNo}/accounts', { cifNo })
  }
  await items('CSR01', 'customers', { query: 'din' })
  await items('CSR01', 'customers', { risk: 'HIGH' })
  await items('AUDITOR01', 'customers', { branch: '002' })
  const accounts = await items('AUDITOR01', 'accounts')
  await items('TELLER01', 'accounts', { query: 'raka' })
  await items('TELLER01', 'accounts', { status: 'ACTIVE', product: accounts[0]?.product ?? accounts[0]?.productCode })
  for (const { accountNo } of accounts) {
    await read('AUDITOR01', 'accounts/{accountNo}', { accountNo })
    await read('AUDITOR01', 'accounts/{accountNo}/statement', { accountNo })
    await items('AUDITOR01', 'accounts/{accountNo}/holds', { accountNo })
  }
  for (const { reference } of await items('AUDITOR01', 'journals')) await read('AUDITOR01', 'journals/{reference}', { reference })
  await items('TELLER21', 'journals')
  for (const filter of [{ status: 'REVERSED' }, { maker: 'TELLER01' }, { accountNo: '001400000001' }, { channel: '5250' }, { txnCode: 'TRF' }, { reference: 'NX40019' }]) await items('AUDITOR01', 'journals', filter)
  for (const { approvalId } of await items('AUDITOR01', 'approvals')) await read('AUDITOR01', 'approvals/{approvalId}', { approvalId })
  await items('HEADTLR01', 'approvals', { status: 'PENDING' })
  await items('AUDITOR01', 'tills')
  await items('TELLER01', 'tills')
  for (const { accountNo } of await items('AUDITOR01', 'term-deposits')) await read('AUDITOR01', 'term-deposits/{accountNo}', { accountNo })
  for (const { accountNo } of await items('AUDITOR01', 'loans')) await read('AUDITOR01', 'loans/{accountNo}', { accountNo })
  await items('BACKOFC01', 'payments/orders')
  await items('BACKOFC01', 'payments/orders', { status: 'SENT' })
  await items('AUDITOR01', 'payments/virtual-accounts')
  await items('TELLER01', 'payments/billers')
  await items('TELLER01', 'payments/merchants')
  await items('BACKOFC01', 'suspense')
  await items('TELLER01', 'fx/rates')
  await items('FINANCE01', 'fx/rates/history', { currency: 'USD' })
  const ledger = await items('AUDITOR01', 'gl/accounts')
  // The seed dates its opening journals. With another first business day the two engines disagree about what came before them.
  if (!movedDate) for (const { gl } of ledger) await items('AUDITOR01', 'gl/ledger/{gl}', { gl })
  await read('AUDITOR01', 'gl/trial-balance')
  await read('AUDITOR01', 'gl/trial-balance', { branch: '001' })
  for (const kind of ['EOD', 'EOM', 'EOY']) await read('AUDITOR01', 'gl/snapshots', { kind, branch: '001', currency: 'IDR', size: 200 })
  for (const report of ['balance-sheet', 'income-statement', 'branch-cash', 'deposit-maturity', 'loan-portfolio'] as const) {
    await read('FINANCE01', `reports/${report}`)
    await read('BRMGR01', `reports/${report}`)
  }
  for (const { runId } of await items('OPER01', 'batch/runs')) await read('OPER01', 'batch/runs/{runId}', { runId })
  await items('BACKOFC01', 'recon/runs')
  await items('BACKOFC01', 'recon/exceptions')
  await items('BACKOFC01', 'risk/flags')
  await items('AUDITOR01', 'audit')
  await items('AUDITOR01', 'audit', { outcome: 'REJECTED' })
  await items('AUDITOR01', 'audit/seals')
  for (const set of ['branches', 'currencies', 'channels', 'roles', 'products', 'gl-accounts', 'txn-codes', 'limits', 'calendar', 'operations', 'errors', 'parameters']) await read('ADMIN01', 'params/{set}', { set })
  // A role without the permission is refused the same way.
  for (const resource of ['audit', 'recon/runs', 'gl/accounts', 'loans', 'risk/flags', 'batch/runs', 'approvals'] as const) await read('CSR01', resource)
  return found
}

test('reads every query of the contract', async () => {
  const openapi = readFileSync(fileURLToPath(new URL('../../contracts/openapi/nexus400.yaml', import.meta.url)), 'utf8')
  const queries = [...openapi.matchAll(/^ {2}\/api\/v1\/(\S+):\n {4}get:/gm)].map(([, path]) => path!)
  // Read elsewhere: the stored result and the server itself by the pages, and the state by the runner of the scenarios.
  expect(queries.filter((path) => !seen.has(path as Resource)).sort()).toEqual(['requests/{requestKey}', 'sandbox/state', 'system/info'])
})
