import { createContext, useContext } from 'react'
import type { ActingUser, ClientFailure } from './client'
import type { ExecutionMode, Schemas } from './contract'

export interface Session {
  /** The engine that gave the last answer. Undefined until one answered, so an unknown engine is never named. */
  mode: ExecutionMode | undefined
  user: ActingUser | undefined
  /** Why the user is unknown. A missing answer must not read as a missing permission. */
  failure?: ClientFailure
  retry: () => void
  can: (permission: string) => boolean
  /** Staff who hold a permission, own branch first and one per role. Empty when nobody but the server knows the staff. */
  candidatesFor: (permission: string, except?: string) => readonly ActingUser[]
  /** Staff of the given roles, for example the approvers of an operation. */
  usersOf: (roles: readonly string[], except?: string) => readonly ActingUser[]
  users: readonly ActingUser[]
  actAs?: (userId: string) => void
  /** Puts the sandbox back to its start. In the simulation everybody may, on a server only who controls the sandbox. */
  reset?: () => Promise<void>
  signOut?: () => void
  /** Build, database and IBM i service of the server. Undefined in the simulation. */
  server?: Schemas['SystemInfo']
}

export const SessionContext = createContext<Session | undefined>(undefined)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('SessionContext is missing')
  return session
}
