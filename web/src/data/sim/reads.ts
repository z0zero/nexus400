import type { EngineState } from '@/engine/types'
import { ClientFailure, type ActingUser } from '../client'
import type { DataOf, ParamsOf, Resource } from '../contract'

export interface SimContext {
  state: EngineState
  user: ActingUser
  /** False when the user may only see records they created. */
  seesAll: boolean
}

interface Access {
  /** Any one of these opens the whole resource. Empty means every signed-in user. */
  any: readonly string[]
  /** Permission that opens the user's own records only, `x-permission-own` in the contract. */
  own?: string
}

export interface SimRead<R extends Resource> {
  access: Access
  run: (context: SimContext, params: ParamsOf<R>) => DataOf<R>
}

export type SimReads<R extends Resource = Resource> = { readonly [K in R]: SimRead<K> }

export const everyone: Access = { any: [] }
export const needs = (...any: readonly string[]): Access => ({ any })

/** Same rules as the REST layer. Returns whether the user sees all records or only their own. */
export function checkAccess({ any, own }: Access, permissions: readonly string[]): boolean {
  if (any.length === 0 || any.some((permission) => permissions.includes(permission))) return true
  if (own && permissions.includes(own)) return false
  throw new ClientFailure('DENIED', 'FORBIDDEN', any[0])
}
