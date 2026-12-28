import currencyFile from '@contracts/catalog/currencies.json'
import roleFile from '@contracts/catalog/roles.json'
import * as queries from '@/engine/queries'
import type { EngineState } from '@/engine/types'
import { authorityOf, permissionsOf, scopeOf } from '../catalog'
import { ClientFailure } from '../client'
import type { CurrentUser, DataOf } from '../contract'
import { journalShape } from './journals'
import { everyone, needs, type SimReads } from './reads'
import { found, toRecord } from './shape'

function currentUser(state: EngineState, userId: string): CurrentUser {
  const user = state.users[userId]
  if (user?.status !== 'ACTIVE') throw new ClientFailure('UNAUTHENTICATED')
  const { name, role, branch } = user
  return {
    userId,
    name,
    role,
    roleName: roleFile.roles.find(({ code }) => code === role)?.name ?? role,
    branch,
    scope: scopeOf(role),
    permissions: permissionsOf(role),
    authority: currencyFile.currencies.map(({ code }) => ({ currency: code, amount: authorityOf(role, code) })).filter(({ amount }) => amount !== '0.00'),
  } as unknown as CurrentUser
}

/** The contract knows two engines behind HTTP. The browser engine says what it is instead of posing as one. */
const simulated = {
  executionMode: 'SIMULATION',
  engine: { name: 'Browser simulation', version: '1.0.0' },
  database: { product: 'In memory', version: null },
  native: { state: 'NOT_CONFIGURED', osRelease: null, serviceVersion: null, missingOperations: [], checkedAt: null, detail: null },
  sandbox: true,
  build: { version: '1.0.0', commit: null, builtAt: null },
} as unknown as DataOf<'system/info'>

export const systemReads: SimReads<'auth/me' | 'system/info' | 'system/business-day' | 'overview' | 'requests/{requestKey}'> = {
  'auth/me': { access: everyone, run: ({ state, user }) => currentUser(state, user.userId) },
  'system/info': { access: everyone, run: () => simulated },
  'system/business-day': { access: everyone, run: ({ state }) => queries.businessDayOutlook(state) },
  overview: {
    access: needs('journal:read'),
    run: ({ state }, scope) => {
      const overview = queries.overview(state, scope)
      return { ...overview, lastJournals: overview.lastJournals.map((row) => toRecord(journalShape, row)) } as DataOf<'overview'>
    },
  },
  'requests/{requestKey}': { access: everyone, run: ({ state, user }, { requestKey }) => found(queries.requestResult(state, requestKey, user.userId), 'NOT_FOUND') as unknown as DataOf<'requests/{requestKey}'> },
}
