import { Component, type ReactNode } from 'react'
import { languageStore, translate } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { Button } from '@/ui/Button'
import { Notice } from '@/ui/States'

/** Keeps a broken page from taking the frame, the menu and the message line with it. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  override render() {
    if (!this.state.broken) return this.props.children
    const language = languageStore.get()
    return (
      <Notice tone="fail" title={translate(nav, language, 'crash.title')} takeFocus actions={<Button onClick={() => window.location.reload()}>{translate(nav, language, 'crash.action')}</Button>}>
        <p>{translate(nav, language, 'crash.body')}</p>
      </Notice>
    )
  }
}
