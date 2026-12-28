import { useEffect, useRef } from 'react'
import type { IntentPhase } from '@/data/intent'
import { session } from '@/i18n/session.id'
import { transfer } from '@/i18n/transfer.id'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { usePageMessage } from '@/lib/dock'
import { openPrompt, useKeys } from '@/lib/keys'
import { terminalId, TerminalTransfer } from '@/pages/transfer/TerminalTransfer'
import { useTransferMessage } from '@/pages/transfer/message'
import { useTransfer } from '@/pages/transfer/useTransfer'
import { IntentOutcome } from '@/ui/IntentOutcome'
import type { SessionControls } from './screens'

/** The 5250 side of the transfer page inside the session: the same draft, the same checks and the same request key. */
export function Transfer({ replace, back }: SessionControls) {
  const t = useT(session)
  const say = useT(transfer)
  const word = useT(common)
  const settled = (phase: IntentPhase) => {
    if (phase.at !== 'DONE') return
    const { approvalId, reference } = phase.result
    if (approvalId) replace({ at: 'APPROVAL', approvalId, note: { text: t('approval.sent', { id: approvalId }), tone: 'wait' } })
    else if (reference) replace({ at: 'INQUIRY', entry: reference, note: { text: t('inquiry.posted', { reference }), tone: 'ok' } })
  }
  const desk = useTransfer(settled)
  const message = useTransferMessage(desk)
  usePageMessage(message)

  // The page of the same name keeps its own view, so this session borrows the 5250 side and gives it back.
  const { setEra } = desk
  const before = useRef(desk.view.era)
  useEffect(() => {
    const previous = before.current
    setEra('5250')
    return () => setEra(previous)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, [])

  const { attempt, problems } = desk
  const handled = useRef(attempt)
  useEffect(() => {
    if (handled.current === attempt) return
    handled.current = attempt
    if (problems[0]) document.getElementById(terminalId(problems[0].field))?.focus()
  })
  useKeys([
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(terminalId('from'))?.focus() },
    { key: 'F12', label: word('key.cancel'), run: () => (desk.intent.phase.at === 'REVIEW' ? desk.backToDraft() : back()) },
  ])
  return (
    <>
      <IntentOutcome intent={desk.intent} onSettled={desk.leave} refused={say('rejected.key')} />
      <TerminalTransfer desk={desk} message={message} twinned={false} />
    </>
  )
}
