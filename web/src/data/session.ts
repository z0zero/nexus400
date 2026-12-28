import { createContext, useContext } from 'react'
import type { ActingUser, ClientFailure } from './client'
import type { ExecutionMode } from './contract'

export interface Session {
  mode: ExecutionMode | undefined
  user: ActingUser | undefined
  /** Why the user is unknown. A missing answer must not read as a missing permission. */
  failure?: ClientFailure
  retry: () => void
  can: (permission: string) => boolean
  /** Demo users who hold a permission, own branch first and one per role. Empty when the server needs a login. */
  candidatesFor: (permission: string, except?: string) => readonly ActingUser[]
  /** Demo users of the given roles, for example the approvers of an operation. */
  usersOf: (roles: readonly string[], except?: string) => readonly ActingUser[]
  users: readonly ActingUser[]
  actAs?: (userId: string) => void
  reset?: () => Promise<void>
  signOut?: () => void
}

export const SessionContext = createContext<Session | undefined>(undefined)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('SessionContext is missing')
  return session
}
