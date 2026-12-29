import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type LazyExoticComponent } from 'react'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'
import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { expectHeading, focusTitle } from '@/lib/arrival'
import { sayAfter, usePageMessage } from '@/lib/dock'
import { formatTime } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { goBack, navigate, parseLocation, useHash } from '@/lib/router'
import { DRAWER, useMedia } from '@/lib/useMedia'
import { Button, LinkButton } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Dock } from '@/ui/Dock'
import { Icon } from '@/ui/icons'
import { Page, Sheet } from '@/ui/Sheet'
import { DeniedState, EmptyState, failureView, LoadingState } from '@/ui/States'
import { isAllowed, type PageProps, type PageRoute } from './area'
import { ErrorBoundary } from './ErrorBoundary'
import { EngineNotice } from './EngineNotice'
import { GoTo } from './GoTo'
import { Brand, GoToButton, NumberedMenu } from './Menu'
import { OpenRequests } from './OpenRequests'
import { findRoute, optionOf } from './routes'
import { SessionDialog } from './SessionDialog'
import { SettingsDialog } from './Settings'
import { StatusLine } from './StatusLine'
import { StorageNotice } from './StorageNotice'
import { TourGuide } from './TourGuide'
import { UserSwitch } from './UserSwitch'
import styles from './Shell.module.css'

type Layer = 'goto' | 'user' | 'settings' | 'menu'

const pages = new Map<PageRoute, LazyExoticComponent<ComponentType<PageProps>>>()

function pageOf(route: PageRoute) {
  let page = pages.get(route)
  if (!page) {
    page = lazy(route.load)
    pages.set(route, page)
  }
  return page
}

/** Function keys every page has. A page overrides a key by declaring its own. */
function useStandardKeys(): void {
  const t = useT(common)
  const { cache } = useBank()
  const refresh = () => sayAfter(() => cache.refresh(), (answered) => (answered ? { text: t('refreshed', { time: formatTime(new Date().toISOString()) }) } : { text: t('refreshed.not'), tone: 'fail' }))
  useKeys([
    { key: 'F3', label: t('key.exit'), run: () => navigate('/') },
    { key: 'F5', label: t('key.refresh'), run: () => void refresh() },
    { key: 'F12', label: t('key.back'), run: () => goBack('/') },
  ])
}

/** Moves focus to the new heading and names the document after it. The page a visit starts with keeps the browser's focus. */
function useArrival(path: string, title: string): void {
  const shown = useRef(path)
  useEffect(() => {
    document.title = `${title} | Nexus400`
  }, [title])
  useEffect(() => {
    window.scrollTo(0, 0)
    const first = shown.current === path
    shown.current = path
    if (first && document.activeElement === document.body) return
    expectHeading()
  }, [path])
}

function DeniedPage({ route, title }: { route: PageRoute; title: string }) {
  const t = useT(common)
  usePageMessage({ text: t('denied.title'), tone: 'wait' })
  return (
    <Page title={title} code={route.code}>
      <Sheet>
        <DeniedState permissions={route.permissions} />
      </Sheet>
    </Page>
  )
}

/** Before the user is known there is nothing to allow or deny. */
function UnknownUserPage({ route, title }: { route: PageRoute; title: string }) {
  const t = useT(common)
  const { failure, retry } = useSession()
  usePageMessage(failure && { text: t(failure.kind === 'OFFLINE' ? 'offline.title' : 'failed.title'), tone: 'wait' })
  return (
    <Page title={title} code={route.code}>
      <Sheet>{failure ? failureView(failure, undefined, retry) : <LoadingState />}</Sheet>
    </Page>
  )
}

function CurrentPage({ path }: { path: string }) {
  const t = useT(nav)
  const text = useText()
  const { can, user } = useSession()
  const found = useMemo(() => findRoute(path), [path])
  const title = found ? text(found.route.title) : t('missing.title')
  useArrival(path, title)
  if (!found) {
    return (
      <Page title={title}>
        <Sheet>
          <EmptyState title={path} action={<LinkButton to="/">{t('missing.action')}</LinkButton>}>
            {t('missing.body')}
          </EmptyState>
        </Sheet>
      </Page>
    )
  }
  const { route, params } = found
  if (!user) return <UnknownUserPage route={route} title={title} />
  if (!isAllowed(route, can)) return <DeniedPage route={route} title={title} />
  const Current = pageOf(route)
  return (
    <ErrorBoundary key={`${path}|${user.userId}`}>
      <Suspense fallback={<LoadingState />}>
        {/* eslint-disable-next-line react-hooks/static-components -- cached per route in `pages`, so its state survives */}
        <Current params={params} />
      </Suspense>
    </ErrorBoundary>
  )
}

export function Shell() {
  const t = useT(nav)
  const word = useT(common)
  const { path } = parseLocation(useHash())
  const drawer = useMedia(DRAWER)
  const { client } = useBank()
  const [layer, setLayer] = useState<Layer>()
  const close = () => setLayer(undefined)
  const found = findRoute(path)
  const option = found && optionOf(found.route)
  useStandardKeys()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      event.preventDefault()
      if (!document.querySelector('dialog[open]')) setLayer('goto')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <>
      <a
        className={styles.skip}
        href="#main"
        onClick={(event) => {
          event.preventDefault()
          focusTitle()
        }}
      >
        {word('skip')}
      </a>
      <StatusLine onUser={() => setLayer('user')} onSettings={() => setLayer('settings')} />
      {drawer && (
        <header className={styles.topbar} data-print="hide">
          <Brand />
          <Button onClick={() => setLayer('menu')} aria-haspopup="dialog">
            <Icon name="menu" />
            {t('menu.open')}
          </Button>
        </header>
      )}
      <div className={styles.frame}>
        {!drawer && (
          <header className={styles.side} data-print="hide">
            <Brand />
            <GoToButton onOpen={() => setLayer('goto')} />
            <NumberedMenu current={option} />
          </header>
        )}
        <main className={styles.main} id="main">
          <StorageNotice onSettings={() => setLayer('settings')} />
          <EngineNotice />
          <OpenRequests />
          <CurrentPage path={path} />
        </main>
      </div>
      <Dock>
        <TourGuide />
      </Dock>
      {layer === 'goto' && <GoTo onClose={close} />}
      {layer === 'user' && (client.login ? <SessionDialog onClose={close} /> : <UserSwitch onClose={close} />)}
      {layer === 'settings' && <SettingsDialog onClose={close} />}
      {layer === 'menu' && (
        <Dialog title={t('menu')} onClose={close} size="side">
          <div className={styles.drawer}>
            <GoToButton onOpen={() => setLayer('goto')} />
            <NumberedMenu current={option} onChoose={close} />
            <p style={{ marginTop: 16 }}>
              <Button onClick={() => setLayer('settings')}>{t('strip.settings')}</Button>
            </p>
          </div>
        </Dialog>
      )}
    </>
  )
}

