import { useEffect, useRef } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { session } from '@/i18n/session.id'
import { openPrompt, useKeys } from '@/lib/keys'
import { TerminalTransfer } from '@/pages/transfer/TerminalTransfer'
import { useTransfer } from '@/pages/transfer/useTransfer'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { fieldIdOf } from '@/ui/posting/eras'
import { useProblemFocus, useWorkMessage } from '@/ui/posting/useWorkPage'
import type { SessionControls } from './screens'
import { SessionLine } from './SessionLine'

/** The 5250 side of the transfer page inside the session: the same draft, the same checks and the same request key. */
export function Transfer({ replace, back }: SessionControls) {
  const t = useT(session)
  const p = useT(posting)
  const word = useT(common)
  const desk = useTransfer({
    onPosted: ({ reference }) => reference && replace({ at: 'INQUIRY', entry: reference, note: { text: t('inquiry.posted', { reference }), tone: 'ok' } }),
    onPending: (approvalId) => replace({ at: 'APPROVAL', approvalId, note: { text: t('approval.sent', { id: approvalId }), tone: 'wait' } }),
  })
  const { work, eras } = desk
  const message = useWorkMessage(work)
  const idOf = (field: string) => fieldIdOf(eras, '5250', field)
  useProblemFocus(work, idOf, true)

  // The page of the same name keeps its own view, so this session borrows the 5250 side and gives it back.
  const { setEra } = eras
  const before = useRef(eras.era)
  useEffect(() => {
    const previous = before.current
    setEra('5250')
    return () => setEra(previous)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, [])

  useKeys([
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(idOf('from'))?.focus() },
    { key: 'F12', label: word('key.cancel'), run: () => (work.intent.phase.at === 'REVIEW' ? work.backToDraft() : back()) },
  ])
  return (
    <>
      <IntentOutcome intent={work.intent} onSettled={work.settle} refused={p('refused')} />
      <TerminalTransfer desk={desk} message={message} twinned={false} line={<SessionLine />} />
    </>
  )
}
