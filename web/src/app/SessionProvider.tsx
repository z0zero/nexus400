import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { permissionsOf } from '@/data/catalog'
import type { ActingUser } from '@/data/client'
import { useBank } from '@/data/context'
import type { ExecutionMode } from '@/data/contract'
import { useRead } from '@/data/query'
import { SessionContext, type Session } from '@/data/session'
import { resetWorkspace } from '@/lib/workspace'

const NOBODY: readonly ActingUser[] = []

/** First user per role, own branch first. */
function onePerRole(users: readonly ActingUser[], branch: string | undefined): readonly ActingUser[] {
  const sorted = [...users].sort((left, right) => Number(right.branch === branch) - Number(left.branch === branch))
  return [...new Map([...sorted].reverse().map((user) => [user.role, user])).values()].reverse()
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { client, cache } = useBank()
  const { data: me, failure, reload } = useRead('auth/me', {})
  const [mode, setMode] = useState<ExecutionMode>()

  useEffect(() => {
    let current = true
    client.executionMode().then(
      (value) => current && setMode(value),
      () => current && setMode(undefined), // unknown engines are never labelled
    )
    return () => {
      current = false
    }
  }, [client, me])
  // Another person or other books start from nothing. A network that changes leaves the pages, and what was typed on them, where they are.
  useEffect(() => client.subscribe((change) => void (change === 'NETWORK' ? cache.refresh() : cache.restart())), [client, cache])

  const users = client.demo?.users() ?? NOBODY
  const usersOf = useCallback((roles: readonly string[], except?: string) => onePerRole(users.filter((user) => roles.includes(user.role) && user.userId !== except), me?.branch), [users, me])
  const session = useMemo<Session>(
    () => ({
      mode,
      user: me && { userId: me.userId, name: me.name, role: me.role, branch: me.branch },
      failure: me ? undefined : failure,
      retry: () => void reload(),
      can: (permission) => (me?.permissions as readonly string[] | undefined)?.includes(permission) ?? false,
      users,
      usersOf,
      candidatesFor: (permission, except) => usersOf([...new Set(users.map(({ role }) => role))].filter((role) => permissionsOf(role).includes(permission)), except),
      actAs: client.demo?.actAs,
      reset: client.demo && (async () => {
        resetWorkspace()
        await client.demo?.reset()
      }),
      signOut: client.login?.signOut,
    }),
    [mode, me, failure, reload, users, usersOf, client],
  )
  return <SessionContext value={session}>{children}</SessionContext>
}
