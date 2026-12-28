import { SimulationEngine, snapshotUsage } from '@/engine'
import { createStore, persistentStore, clearPersisted, readPersisted, writePersisted, type Persistence } from '@/lib/store'
import { permissionsOf } from './catalog'
import { ClientFailure, type ActingUser, type BankClient, type CommandOutcome, type NetworkCondition, type StorageState } from './client'
import type { CommandChannel, CommandResult, DataOf, Operation, ParamsOf, Resource } from './contract'
import { controlReads } from './sim/control'
import { customerReads } from './sim/customers'
import { journalReads } from './sim/journals'
import { ledgerReads } from './sim/ledger'
import { productReads } from './sim/products'
import { checkAccess, type SimRead, type SimReads } from './sim/reads'
import { systemReads } from './sim/system'

const DEFAULT_USER = 'TELLER01'
const NETWORK: readonly NetworkCondition[] = ['NORMAL', 'OFFLINE', 'LOSE_REQUEST', 'LOSE_REPLY']

const isText = (value: unknown): value is string => typeof value === 'string'
const session = <T>(name: string, accepts: (value: unknown) => value is T): Persistence<T> => ({ key: `nexus400.${name}`, version: 1, area: 'session', accepts })
const snapshotSlot = session('snapshot', isText)

/** Only the normalised state of a scenario run is missing: it belongs to the parity runner, not to a screen. */
const reads: SimReads<Exclude<Resource, 'sandbox/state'>> = { ...systemReads, ...customerReads, ...journalReads, ...controlReads, ...productReads, ...ledgerReads }

/** Continues where this tab left off. A snapshot of another engine version is dropped, not repaired. */
function openEngine(engine: SimulationEngine): SimulationEngine {
  const stored = readPersisted(snapshotSlot)
  if (stored === undefined) return engine
  try {
    engine.restore(stored)
  } catch {
    clearPersisted(snapshotSlot)
  }
  return engine
}

/**
 * The bank in this browser tab: same contract, permissions and rules as the servers, no network and no login.
 * Without keep it lives only as long as the page that made it and never touches the bank of the tab.
 */
export function createSimClient(engine: SimulationEngine = SimulationEngine.fromCoreSeed(), { keep = true }: { keep?: boolean } = {}): BankClient {
  if (keep) openEngine(engine)
  const open = <T>(persistence: Persistence<T>, initial: T) => (keep ? persistentStore(persistence, initial) : createStore(initial))
  const acting = open(session('user', isText), DEFAULT_USER)
  const network = open(
    session('network', (value): value is NetworkCondition => NETWORK.includes(value as NetworkCondition)),
    'NORMAL',
  )
  const storage = createStore<StorageState>('SAVED')
  const listeners = new Set<() => void>()
  const announce = () => listeners.forEach((listener) => listener())

  const save = () => {
    if (!keep) return
    const snapshot = engine.snapshot()
    const saved = writePersisted(snapshotSlot, snapshot)
    storage.set(saved ? (snapshotUsage(snapshot).nearlyFull ? 'NEARLY_FULL' : 'SAVED') : 'FAILED')
  }

  const currentUser = (): ActingUser => {
    const user = engine.state.users[acting.get()] ?? engine.state.users[DEFAULT_USER]
    if (!user) throw new ClientFailure('UNAUTHENTICATED')
    return user
  }

  async function read<R extends Resource>(resource: R, params: ParamsOf<R>): Promise<DataOf<R>> {
    if (network.get() === 'OFFLINE') throw new ClientFailure('OFFLINE')
    const entry = (reads as Partial<Record<Resource, unknown>>)[resource] as SimRead<R> | undefined
    if (!entry) throw new ClientFailure('REFUSED', undefined, `${resource} is not part of the simulation`)
    const user = currentUser()
    return entry.run({ state: engine.state, user, seesAll: checkAccess(entry.access, permissionsOf(user.role)) }, params)
  }

  const send = (userId: string, operation: Operation, payload: unknown, { requestKey, channel }: { requestKey: string; channel: CommandChannel }): CommandOutcome => {
    const condition = network.get()
    if (condition === 'OFFLINE') return { kind: 'NOT_SENT' }
    if (condition !== 'NORMAL') network.set('NORMAL')
    if (condition === 'LOSE_REQUEST') return { kind: 'UNKNOWN' }
    const result = engine.execute({ operation, channel, userId, requestKey, payload: payload as Readonly<Record<string, unknown>> })
    save()
    return condition === 'LOSE_REPLY' ? { kind: 'UNKNOWN' } : { kind: 'RESULT', result }
  }

  return {
    kind: 'simulation',
    executionMode: async () => 'SIMULATION',
    read,

    command: async (operation, payload, options) => send(currentUser().userId, operation, payload, options),

    async storedResult(requestKey): Promise<CommandResult | undefined> {
      try {
        return (await read('requests/{requestKey}', { requestKey })) as unknown as CommandResult
      } catch (error) {
        if (error instanceof ClientFailure && error.kind === 'NOT_FOUND') return undefined
        throw error
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    demo: {
      storage,
      users: () => Object.values(engine.state.users).filter(({ role, status }) => role !== 'CHANNEL' && status === 'ACTIVE'),
      actAs(userId) {
        acting.set(userId)
        announce()
      },
      commandAs: async (userId, operation, payload, options) => send(userId, operation, payload, options),
      async reset() {
        engine.reset()
        if (keep) clearPersisted(snapshotSlot)
        storage.set('SAVED')
        network.set('NORMAL')
        acting.set(DEFAULT_USER)
        announce()
      },
      network: network.get,
      setNetwork(condition) {
        network.set(condition)
        announce()
      },
      setFault: (point) => engine.setFault(point),
    },
  }
}
