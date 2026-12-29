import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { permissionsOf } from '@/data/catalog'
import type { ActingUser, LoginControls, OutsideChange, SignInState } from '@/data/client'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { SessionContext, type Session } from '@/data/session'
import { SANDBOX_STAFF } from '@/data/staff'
import { createStore, useStore } from '@/lib/store'
import { resetWorkspace } from '@/lib/workspace'

const NOBODY: readonly ActingUser[] = []
const NO_LOGIN = createStore<SignInState>({ at: 'SIGNED_OUT' })
/** The server accepts a session a little longer than it says, and the two clocks may differ. */
const ASK_AGAIN_MS = 30_000
/** A browser fires a timer at once when its delay is longer than 24 days. */
const LONGEST_WAIT_MS = 86_400_000

/** At its end a session is not cut off by the clock of this browser. The server is asked, and only its refusal ends it. */
function useSessionEnd(login: LoginControls | undefined, ask: () => Promise<void>): void {
  const state = useStore(login?.state ?? NO_LOGIN)
  const expiresAt = state.at === 'SIGNED_IN' ? state.expiresAt : undefined
  useEffect(() => {
    if (expiresAt === undefined) return
    let timer: ReturnType<typeof setTimeout>
    const wait = (delay: number) => {
      timer = setTimeout(() => {
        void ask()
        wait(ASK_AGAIN_MS)
      }, delay)
    }
    wait(Math.min(LONGEST_WAIT_MS, Math.max(ASK_AGAIN_MS, Date.parse(expiresAt) - Date.now())))
    return () => clearTimeout(timer)
  }, [expiresAt, ask])
}

/** First user per role, own branch first. */
function onePerRole(users: readonly ActingUser[], branch: string | undefined): readonly ActingUser[] {
  const sorted = [...users].sort((left, right) => Number(right.branch === branch) - Number(left.branch === branch))
  return [...new Map([...sorted].reverse().map((user) => [user.role, user])).values()].reverse()
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { client, cache } = useBank()
  const { data: me, failure, reload } = useRead('auth/me', {})
  const { data: info } = useRead('system/info', {}, { when: client.login !== undefined && me !== undefined })
  const mode = useStore(client.engine)
  useSessionEnd(client.login, reload)

  // Another person or other books start from nothing. A network that changes leaves the pages, and what was typed on them, where they are.
  useEffect(() => {
    const react: Record<OutsideChange, () => Promise<unknown>> = { SESSION: () => cache.restart(), RENEWED: () => cache.renew(), NETWORK: () => cache.refresh() }
    return client.subscribe((change) => void react[change]())
  }, [client, cache])

  // The contract has no query for staff. The staff of a sandbox is known, that of any other bank keeps its user ids.
  const users = client.demo?.users() ?? (info?.sandbox ? SANDBOX_STAFF : NOBODY)
  const usersOf = useCallback((roles: readonly string[], except?: string) => onePerRole(users.filter((user) => roles.includes(user.role) && user.userId !== except), me?.branch), [users, me])
  const can = useCallback((permission: string) => (me?.permissions as readonly string[] | undefined)?.includes(permission) ?? false, [me])
  const session = useMemo<Session>(
    () => ({
      mode,
      user: me && { userId: me.userId, name: me.name, role: me.role, branch: me.branch },
      failure: me ? undefined : failure,
      retry: () => void reload(),
      can,
      users,
      usersOf,
      candidatesFor: (permission, except) => usersOf([...new Set(users.map(({ role }) => role))].filter((role) => permissionsOf(role).includes(permission)), except),
      actAs: client.demo?.actAs,
      reset: client.demo
        ? async () => {
            resetWorkspace()
            await client.demo?.reset()
          }
        : info?.sandbox && can('sandbox:control')
          ? client.login?.resetSandbox
          : undefined,
      signOut: client.login?.signOut,
      server: info,
    }),
    [mode, me, info, can, failure, reload, users, usersOf, client],
  )
  return <SessionContext value={session}>{children}</SessionContext>
}
