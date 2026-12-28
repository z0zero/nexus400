import './styles/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/app/App'
import { applyLanguage, languageStore } from '@/i18n/core'
import { applyPreferences } from '@/app/preferences'
import { createClient } from '@/data/create-client'

applyPreferences()
applyLanguage(languageStore.get())

const client = await createClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
)
