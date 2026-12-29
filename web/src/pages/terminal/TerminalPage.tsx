import { useEffect, useRef, useState } from 'react'
import { useSession } from '@/data/session'
import { common } from '@/i18n/common.id'
import { session } from '@/i18n/session.id'
import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useKeys } from '@/lib/keys'
import { navigate } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { Facts } from '@/ui/Facts'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Inquiry } from './Inquiry'
import { ApprovalList, BatchList, JournalList, RunSteps } from './Lists'
import { Menu } from './Menu'
import { Request } from './Request'
import { START, type Screen, type SessionControls, type Stack } from './screens'
import styles from './Session.module.css'
import { SignOn } from './SignOn'
import { Transfer } from './Transfer'

function CurrentScreen({ screen, controls }: { screen: Screen; controls: SessionControls }) {
  switch (screen.at) {
    case 'SIGN_ON':
      return <SignOn {...controls} note={screen.note} />
    case 'MENU':
      return <Menu {...controls} />
    case 'TRANSFER':
      return <Transfer {...controls} />
    case 'INQUIRY':
      return <Inquiry {...controls} entry={screen.entry} note={screen.note} />
    case 'JOURNAL':
      return <JournalList {...controls} />
    case 'APPROVALS':
      return <ApprovalList {...controls} />
    case 'APPROVAL':
      return <Request {...controls} approvalId={screen.approvalId} note={screen.note} />
    case 'BATCH':
      return <BatchList {...controls} />
    case 'RUN':
      return <RunSteps {...controls} runId={screen.runId} />
  }
}

/** A whole 5250 session. Screens lie on a stack: F12 takes the top one away, F3 everything above the menu. */
export default function TerminalPage() {
  const t = useT(session)
  const word = useT(common)
  const title = useT(nav)
  const narrow = useMedia(NARROW)
  const { mode } = useSession()
  const [stack, setStack] = useState<Stack>(START)
  const [turns, setTurns] = useState(0)
  const area = useRef<HTMLDivElement>(null)
  const top = stack.at(-1)!

  const move = (next: Stack) => {
    setStack(next)
    setTurns((count) => count + 1)
  }
  const signOff = () => move([{ at: 'SIGN_ON', note: { text: t('signon.off') } }])
  const back = () => (stack.length > 2 ? move(stack.slice(0, -1) as unknown as Stack) : stack.length === 2 ? signOff() : navigate('/'))
  const controls: SessionControls = {
    open: (screen) => move([...stack, screen]),
    replace: (screen) => move([...stack.slice(0, -1), screen] as unknown as Stack),
    back,
  }
  useKeys([
    { key: 'F3', label: stack.length > 2 ? t('menu') : word('key.exit'), run: () => (stack.length > 2 ? move(stack.slice(0, 2) as unknown as Stack) : back()) },
    { key: 'F12', label: word('key.back'), run: back },
  ])

  // A new screen puts the cursor into its first field. A phone would open its keyboard over the screen, so there only the panel is reached.
  useEffect(() => {
    if (turns === 0) return
    const field = narrow ? null : area.current?.querySelector<HTMLElement>('input:not([readonly])')
    ;(field ?? area.current?.querySelector<HTMLElement>('section[tabindex]') ?? area.current)?.focus()
    if (narrow) area.current?.scrollIntoView({ block: 'start' })
  }, [turns, narrow])

  return (
    <Page title={title('terminal')} code="NXMNU01" sub={t('sub')}>
      <div ref={area} tabIndex={-1} className={styles.area}>
        <CurrentScreen key={turns} screen={top} controls={controls} />
      </div>
      <Sheet>
        <Section title={t('keys')} note={t('keys.note')}>
          <Facts items={(['enter', 'exit', 'reset', 'roll', 'f3', 'f12'] as const).map((key) => ({ label: t(`keys.${key}`), value: t(`keys.${key}.does`) }))} />
        </Section>
        <Section title={t('about')}>
          <div className={styles.about}>
            {mode && <p>{t(`about.${mode}`)}</p>}
            <p>{t('about.native')}</p>
          </div>
        </Section>
      </Sheet>
    </Page>
  )
}
