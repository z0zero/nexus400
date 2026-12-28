import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { languageStore } from '@/i18n/core'
import { resetWorkspace } from '@/lib/workspace'
import { setWidth } from './app'

// Page tests type whole forms. On a busy machine that takes longer than the defaults allow.
configure({ asyncUtilTimeout: 5_000 })
vi.setConfig({ testTimeout: 30_000 })

// jsdom has no modal dialogs. This keeps the parts the components rely on: the open attribute and the cancel event.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
}
if (typeof window !== 'undefined') window.scrollTo = () => undefined

beforeEach(() => {
  if (typeof window === 'undefined') return
  sessionStorage.clear()
  localStorage.clear()
  resetWorkspace()
  languageStore.set('en')
  setWidth(1440)
})
afterEach(() => cleanup())
