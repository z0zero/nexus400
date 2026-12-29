import { Activity, useEffect, useRef, useState } from 'react'
import { applyLanguage, languageStore } from '@/i18n/core'
import type { BankClient, LoginControls } from '@/data/client'
import { BankContext, useBank } from '@/data/context'
import { QueryCache } from '@/data/query'
import { useSession } from '@/data/session'
import { expectHeading } from '@/lib/arrival'
import { listenForKeys } from '@/lib/keys'
import { useStore } from '@/lib/store'
import { applyPreferences, densityStore, themeStore } from './preferences'
import { LoginPage } from './LoginPage'
import { SessionProvider } from './SessionProvider'
import { Shell } from './Shell'

/**
 * The bank behind a sign-in. When a session ends by itself, the pages of its user leave the screen but not the tab, so that a half
 * filled form is still there after signing in again. A server that is away ends no session: the pages say so themselves.
 */
function Guarded({ login }: { login: LoginControls }) {
  const state = useStore(login.state)
  const { user } = useSession()
  const present = state.at === 'SIGNED_IN'
  const worker = present ? state.userId : state.ended?.why === 'EXPIRED' ? state.ended.userId : undefined

  // The sign-in page took the focus with it.
  const wasAway = useRef(false)
  const arrived = present && user !== undefined
  useEffect(() => {
    if (!present) wasAway.current = true
    if (!arrived || !wasAway.current) return
    wasAway.current = false
    if (document.activeElement === document.body) expectHeading()
  }, [present, arrived])

  return (
    <>
      {worker !== undefined && (
        <Activity key={worker} mode={present ? 'visible' : 'hidden'}>
          <Shell />
        </Activity>
      )}
      {!present && <LoginPage login={login} state={state} />}
    </>
  )
}

function Gate() {
  const { client } = useBank()
  return client.login ? <Guarded login={client.login} /> : <Shell />
}

export function App({ client }: { client: BankClient }) {
  const [bank] = useState(() => ({ client, cache: new QueryCache() }))
  useEffect(() => {
    applyPreferences()
    applyLanguage(languageStore.get())
    const stops = [listenForKeys(), themeStore.subscribe(applyPreferences), densityStore.subscribe(applyPreferences), languageStore.subscribe(() => applyLanguage(languageStore.get()))]
    return () => stops.forEach((stop) => stop())
  }, [])
  return (
    <BankContext value={bank}>
      <SessionProvider>
        <Gate />
      </SessionProvider>
    </BankContext>
  )
}
