import { SimulationEngine, snapshotUsage } from '@/engine'
import { createStore, persistentStore, clearPersisted, isStored, readPersisted, storageWorks, writePersisted, type Persistence } from '@/lib/store'
import { resetWorkspace } from '@/lib/workspace'
import { permissionsOf } from './catalog'
import { ClientFailure, type ActingUser, type BankClient, type CommandSender, type NetworkCondition, type OutsideChange, type StorageState } from './client'
import type { CommandResult, DataOf, ExecutionMode, ParamsOf, Resource } from './contract'
import { controlReads } from './sim/control'
import { customerReads } from './sim/customers'
import { journalReads } from './sim/journals'
import { ledgerReads } from './sim/ledger'
import { productReads } from './sim/products'
import { checkAccess, type SimRead, type SimReads } from './sim/reads'
import { systemReads } from './sim/system'

const DEFAULT_USER = 'TELLER01'
const SERVICE_ROLE = 'CHANNEL'
const NETWORK: readonly NetworkCondition[] = ['NORMAL', 'OFFLINE', 'LOSE_REQUEST', 'LOSE_REPLY']

const isText = (value: unknown): value is string => typeof value === 'string'
const session = <T>(name: string, accepts: (value: unknown) => value is T): Persistence<T> => ({ key: `nexus400.${name}`, version: 1, area: 'session', accepts })
const snapshotSlot = session('snapshot', isText)

/** Only the normalised state of a scenario run is missing: it belongs to the parity runner, not to a screen. */
const reads: SimReads<Exclude<Resource, 'sandbox/state'>> = { ...systemReads, ...customerReads, ...journalReads, ...controlReads, ...productReads, ...ledgerReads }

/**
 * Continues where this tab left off. A snapshot of another engine version is dropped, not repaired, and with it the drafts
 * and request keys that belonged to its books. Returns whether that happened.
 */
function openEngine(engine: SimulationEngine): boolean {
  if (!isStored(snapshotSlot)) return false
  try {
    engine.restore(readPersisted(snapshotSlot) ?? '')
    return false
  } catch {
    clearPersisted(snapshotSlot)
    resetWorkspace()
    return true
  }
}

/**
 * The bank in this browser tab: same contract, permissions and rules as the servers, no network and no login.
 * Without keep it lives only as long as the page that made it and never touches the bank of the tab.
 */
export function createSimClient(engine: SimulationEngine = SimulationEngine.fromCoreSeed(), { keep = true }: { keep?: boolean } = {}): BankClient {
  const dropped = createStore(keep && openEngine(engine))
  const open = <T>(persistence: Persistence<T>, initial: T) => (keep ? persistentStore(persistence, initial) : createStore(initial))
  const acting = open(session('user', isText), DEFAULT_USER)
  const network = open(
    session('network', (value): value is NetworkCondition => NETWORK.includes(value as NetworkCondition)),
    'NORMAL',
  )
  const blocked = keep && !storageWorks('session')
  const storage = createStore<StorageState>(blocked ? 'BLOCKED' : 'SAVED')
  const listeners = new Set<(change: OutsideChange) => void>()
  const announce = (change: OutsideChange) => listeners.forEach((listener) => listener(change))

  const save = () => {
    if (!keep || blocked) return
    const snapshot = engine.snapshot()
    const saved = writePersisted(snapshotSlot, snapshot)
    storage.set(saved ? (snapshotUsage(snapshot).nearlyFull ? 'NEARLY_FULL' : 'SAVED') : 'FAILED')
  }

  const known = (user: ActingUser | undefined): ActingUser => {
    if (!user) throw new ClientFailure('UNAUTHENTICATED')
    return user
  }
  const currentUser = () => known(engine.state.users[acting.get()] ?? engine.state.users[DEFAULT_USER])
  const serviceUser = () => known(Object.values(engine.state.users).find(({ role }) => role === SERVICE_ROLE))

  async function readAs<R extends Resource>(user: ActingUser, resource: R, params: ParamsOf<R>): Promise<DataOf<R>> {
    if (network.get() === 'OFFLINE') throw new ClientFailure('OFFLINE')
    const entry = (reads as Partial<Record<Resource, unknown>>)[resource] as SimRead<R> | undefined
    if (!entry) throw new ClientFailure('REFUSED', undefined, `${resource} is not part of the simulation`)
    return entry.run({ state: engine.state, user, seesAll: checkAccess(entry.access, permissionsOf(user.role)) }, params)
  }

  /** One way in for everyone: the person at the screen, another user and the channels differ only in who sends. */
  const senderFor = (identity: () => ActingUser): CommandSender => ({
    async command(operation, payload, { requestKey, channel }) {
      const condition = network.get()
      if (condition === 'OFFLINE') return { kind: 'NOT_SENT' }
      if (condition !== 'NORMAL') network.set('NORMAL')
      if (condition === 'LOSE_REQUEST') return { kind: 'UNKNOWN' }
      const result = engine.execute({ operation, channel, userId: identity().userId, requestKey, payload: payload as Readonly<Record<string, unknown>> })
      save()
      return condition === 'LOSE_REPLY' ? { kind: 'UNKNOWN' } : { kind: 'RESULT', result }
    },

    async storedResult(requestKey) {
      try {
        return (await readAs(identity(), 'requests/{requestKey}', { requestKey })) as unknown as CommandResult
      } catch (error) {
        if (error instanceof ClientFailure && error.kind === 'NOT_FOUND') return undefined
        throw error
      }
    },
  })

  return {
    kind: 'simulation',
    engine: createStore<ExecutionMode | undefined>('SIMULATION'),
    read: async (resource, params) => readAs(currentUser(), resource, params),
    ...senderFor(currentUser),

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    demo: {
      storage,
      dropped,
      users: () => Object.values(engine.state.users).filter(({ role, status }) => role !== SERVICE_ROLE && status === 'ACTIVE'),
      actAs(userId) {
        acting.set(userId)
        announce('SESSION')
      },
      senderAs: (userId) => senderFor(userId === undefined ? serviceUser : () => known(engine.state.users[userId])),
      async reset() {
        engine.reset()
        if (keep) clearPersisted(snapshotSlot)
        storage.set(blocked ? 'BLOCKED' : 'SAVED')
        dropped.set(false)
        network.set('NORMAL')
        acting.set(DEFAULT_USER)
        announce('SESSION')
      },
      network: network.get,
      setNetwork(condition) {
        network.set(condition)
        announce('NETWORK')
      },
      setFault: (point) => engine.setFault(point),
    },
  }
}
