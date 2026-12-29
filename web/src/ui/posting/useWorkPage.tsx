import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import { posting } from '@/i18n/posting.id'
import { usePageMessage, type Message } from '@/lib/dock'
import { useKeys, type KeyAction } from '@/lib/keys'
import { goBack, navigate } from '@/lib/router'
import { Button, ButtonRow } from '../Button'
import { Dialog } from '../Dialog'
import { useClosedDay } from './usePolicy'
import type { Work } from './useWork'

/** The docked message for every step of the work. The page only says what is asked for while nothing happened yet. */
export function useWorkMessage<Draft>({ operation, intent, problems }: Work<Draft>, resting?: string | Message): Message {
  const t = useT(posting)
  const word = useT(common)
  const text = useText()
  const closed = useClosedDay(operation)
  const { phase } = intent
  const message = ((): Message => {
    if (problems.length === 1) return { text: problems[0]!.text, tone: 'fail' }
    if (problems.length > 1) return { text: word('problem.count', { count: problems.length }), tone: 'fail' }
    switch (phase.at) {
      case 'REVIEW':
        return closed ? { text: closed, tone: 'wait' } : { text: t('message.review') }
      case 'SENDING':
        return { text: t('message.sending'), tone: 'wait' }
      case 'DONE': // the page after it opens when the figures have been read again
        return { text: t('message.answered'), tone: 'wait' }
      case 'UNKNOWN':
        return { text: t(phase.checked ? 'message.unknownChecked' : 'message.unknown'), tone: 'unknown' }
      case 'OFFLINE':
        return { text: t('message.offline'), tone: 'wait' }
      case 'CONFLICT':
        return { text: word('conflict.title'), tone: 'fail' }
      case 'REJECTED':
      case 'FAILED':
        return { text: text(errorText(phase.error.symbol)), tone: 'fail', code: errorEntry(phase.error.symbol).code }
      default:
        if (closed) return { text: closed, tone: 'wait' }
        return typeof resting === 'object' ? resting : { text: resting ?? t('message.draft') }
    }
  })()
  usePageMessage(message)
  return message
}

/** One problem: straight to its field. Several: the summary above the form takes the focus. `idOf` names the control of a field. */
export function useProblemFocus<Draft>({ attempt, problems }: Work<Draft>, idOf: (field: string) => string, always = false): void {
  const handled = useRef(attempt)
  useEffect(() => {
    if (handled.current === attempt) return
    handled.current = attempt
    if (problems[0] && (always || problems.length === 1)) document.getElementById(idOf(problems[0].field))?.focus()
  })
}

/** Exit and cancel ask first when something was typed. Returns the question while it is open. */
export function useWorkKeys<Draft>(work: Work<Draft>, back: string, more: readonly KeyAction[] = []): ReactNode {
  const t = useT(posting)
  const word = useT(common)
  const [leaving, setLeaving] = useState<() => void>()
  const leaveTo = (go: () => void) => (work.untouched ? go() : setLeaving(() => go))
  useKeys([
    { key: 'F3', label: word('key.exit'), run: () => leaveTo(() => navigate('/')) },
    ...more,
    { key: 'F12', label: word('key.cancel'), run: () => (work.intent.phase.at === 'REVIEW' ? work.backToDraft() : leaveTo(() => goBack(back))) },
  ])
  return (
    leaving && (
      <Dialog title={t('exit.title')} onClose={() => setLeaving(undefined)}>
        <p>{t('exit.body')}</p>
        <ButtonRow>
          <Button look="primary" onClick={leaving}>
            {t('exit.keep')}
          </Button>
          {/* An open outcome cannot be discarded, because the money may have moved. */}
          {!work.intent.locked && (
            <Button
              onClick={() => {
                work.discard()
                leaving()
              }}
            >
              {t('exit.discard')}
            </Button>
          )}
          <Button onClick={() => setLeaving(undefined)}>{t('exit.stay')}</Button>
        </ButtonRow>
      </Dialog>
    )
  )
}
