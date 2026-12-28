import { useEffect, useState } from 'react'
import { applyLanguage, languageStore } from '@/i18n/core'
import type { BankClient } from '@/data/client'
import { BankContext } from '@/data/context'
import { QueryCache, useRead } from '@/data/query'
import { listenForKeys } from '@/lib/keys'
import { applyPreferences, densityStore, themeStore } from './preferences'
import { useBank } from '@/data/context'
import { LoginPage } from './LoginPage'
import { SessionProvider } from './SessionProvider'
import { Shell } from './Shell'

function Gate() {
  const { client } = useBank()
  const { failure } = useRead('auth/me', {})
  if (client.login && (failure?.kind === 'UNAUTHENTICATED' || failure?.kind === 'NO_REPLY')) return <LoginPage login={client.login} />
  return <Shell />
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
