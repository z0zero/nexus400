import './styles/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/app/App'
import { applyLanguage, languageStore } from '@/i18n/core'
import { applyPreferences } from '@/app/preferences'
import { createClient } from '@/data/create-client'
import { href } from '@/lib/router'

const FIRST_PAGE = '/tours'

applyPreferences()
applyLanguage(languageStore.get())

const client = await createClient()

// The bare address is the first page of a visit. Someone who works on a server starts at the day sheet as before.
if (client.demo && !window.location.hash) window.location.replace(href(FIRST_PAGE))

if (import.meta.env.VITE_NEXUS_OFFLINE) {
  const keep = () => void import('@/app/offline').then(({ keepForOffline }) => keepForOffline())
  if (document.readyState === 'complete') keep()
  else window.addEventListener('load', keep, { once: true })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
)
