import { useEffect, useRef, useState } from 'react'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import { transfer } from '@/i18n/transfer.id'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { openPrompt, useKeys } from '@/lib/keys'
import { goBack, navigate } from '@/lib/router'
import { COMPARE, useMedia } from '@/lib/useMedia'
import { Button, ButtonRow } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { tidyAmount } from '@/ui/MoneyInput'
import { Page } from '@/ui/Sheet'
import { Segments } from '@/ui/Tabs'
import type { Era } from './desk'
import { TERMINAL_FORM, terminalId, TerminalTransfer } from './TerminalTransfer'
import { TransferReview } from './TransferReview'
import { useTransfer, type TransferControls } from './useTransfer'
import { WEB_FORM, webId, WebTransfer } from './WebTransfer'
import styles from './Transfer.module.css'

const idIn = (era: Era) => (era === 'web' ? webId : terminalId)

function useMessage(desk: TransferControls): Message {
  const t = useT(transfer)
  const word = useT(common)
  const text = useText()
  const { phase } = desk.intent
  if (desk.problems.length === 1) return { text: desk.problems[0]!.text, tone: 'fail' }
  if (desk.problems.length > 1) return { text: word('problem.count', { count: desk.problems.length }), tone: 'fail' }
  switch (phase.at) {
    case 'REVIEW':
      return { text: t('message.review') }
    case 'SENDING':
      return { text: t('message.sending'), tone: 'wait' }
    case 'UNKNOWN':
      return { text: t('message.unknown'), tone: 'unknown' }
    case 'OFFLINE':
      return { text: t('message.offline'), tone: 'wait' }
    case 'CONFLICT':
      return { text: word('conflict.title'), tone: 'fail' }
    case 'REJECTED':
    case 'FAILED':
      return { text: text(errorText(phase.error.symbol)), tone: 'fail', code: errorEntry(phase.error.symbol).code }
    default:
      return { text: t('message.draft') }
  }
}

export default function TransferPage() {
  const t = useT(transfer)
  const word = useT(common)
  const desk = useTransfer()
  const wide = useMedia(COMPARE)
  const compare = wide && desk.view.compare
  const { era } = desk.view
  const [leaving, setLeaving] = useState<() => void>()
  const message = useMessage(desk)
  const inTerminal = era === '5250'

  const focusField = (target: Era) => document.getElementById(idIn(target)(desk.field ?? 'from'))?.focus()
  const turned = useRef<Era>(undefined)
  const turn = () => {
    const target: Era = inTerminal ? 'web' : '5250'
    turned.current = target
    // The field leaves the page without losing the focus first, so its own tidying never runs.
    desk.change({ amount: tidyAmount(desk.draft.amount, desk.currency) })
    desk.setEra(target)
    if (compare) focusField(target)
  }
  // After F9 the same field of the other interface has the keyboard, so typing simply continues.
  useEffect(() => {
    if (turned.current !== era) return
    turned.current = undefined
    focusField(era)
  })

  // One problem: straight to the field. Several in the web form: the summary takes focus instead.
  const { attempt, problems } = desk
  const handled = useRef(attempt)
  useEffect(() => {
    if (handled.current === attempt) return
    handled.current = attempt
    if (problems[0] && (inTerminal || problems.length === 1)) document.getElementById(idIn(era)(problems[0].field))?.focus()
  })

  const leaveTo = (go: () => void) => (desk.untouched ? go() : setLeaving(() => go))
  useKeys([
    { key: 'F3', label: word('key.exit'), run: () => leaveTo(() => navigate('/')) },
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(idIn(era)('from'))?.focus() },
    { key: 'F9', label: word(compare ? 'key.eraOther' : inTerminal ? 'key.eraWeb' : 'key.era5250'), run: turn },
    { key: 'F12', label: word('key.cancel'), run: () => (desk.intent.phase.at === 'REVIEW' ? desk.backToDraft() : leaveTo(() => goBack('/'))) },
  ])
  usePageMessage(message)
  usePrimaryAction(
    desk.intent.locked
      ? undefined
      : inTerminal && desk.reviewing
        ? { label: t(desk.needsApproval ? 'submit' : 'post'), form: TERMINAL_FORM }
        : { label: t('review'), form: inTerminal ? TERMINAL_FORM : WEB_FORM, busy: desk.checking },
  )

  const view = compare ? 'compare' : era
  return (
    <Page
      title={t('title')}
      code="NXTRF01"
      sub={t('sub')}
      tools={
        <Segments
          label={t('view')}
          value={view}
          options={[{ value: 'web', label: t('view.web') }, { value: '5250', label: t('view.5250') }, ...(wide ? [{ value: 'compare' as const, label: t('view.compare') }] : [])]}
          onChange={(next) => {
            desk.setCompare(next === 'compare')
            if (next !== 'compare') desk.setEra(next)
          }}
        />
      }
    >
      <IntentOutcome intent={desk.intent} onSettled={desk.leave} refused={t('rejected.key')} />
      <div className={compare ? styles.split : styles.single}>
        {(compare || !inTerminal) && <WebTransfer desk={desk} twinned={compare} />}
        {(compare || inTerminal) && (
          <div className={styles.terminal}>
            <TerminalTransfer desk={desk} message={message} twinned={compare} />
          </div>
        )}
      </div>
      {desk.reviewing && !inTerminal && <TransferReview desk={desk} />}
      {leaving && (
        <Dialog title={t('exit.title')} onClose={() => setLeaving(undefined)}>
          <p>{t('exit.body')}</p>
          <ButtonRow>
            <Button look="primary" onClick={leaving}>
              {t('exit.keep')}
            </Button>
            {/* An open outcome cannot be discarded, because the money may have moved. */}
            {!desk.intent.locked && (
              <Button
                onClick={() => {
                  desk.discard()
                  leaving()
                }}
              >
                {t('exit.discard')}
              </Button>
            )}
            <Button onClick={() => setLeaving(undefined)}>{t('exit.stay')}</Button>
          </ButtonRow>
        </Dialog>
      )}
    </Page>
  )
}
