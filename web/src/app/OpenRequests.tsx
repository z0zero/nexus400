import { useState } from 'react'
import type { IntentPhase } from '@/data/intent'
import { attended, openOutcomes, type OpenOutcome } from '@/data/outcomes'
import { useSession } from '@/data/session'
import { useIntent } from '@/data/useIntent'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { say } from '@/lib/dock'
import { formatAccountNo } from '@/lib/format'
import { useStore } from '@/lib/store'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { openApproval } from '@/ui/posting/useWork'
import { Notice } from '@/ui/States'
import styles from './Shell.module.css'

const ACCOUNT = /^\d{12}$/

/** One request without an answer. It knows nothing about the fields that were sent, only how to find out what became of them. */
function OpenRequestDialog({ title, outcome, onClose }: { title: string; outcome: OpenOutcome; onClose: () => void }) {
  const t = useT(posting)
  const word = useT(common)
  const intent = useIntent(outcome.store)
  const settle = (phase: IntentPhase) => {
    if (phase.at !== 'DONE') return
    onClose()
    const { status, approvalId, reference } = phase.result
    if (status === 'PENDING_APPROVAL' && approvalId) openApproval(approvalId)
    else say({ text: reference ? t('message.posted', { reference }) : t('open.done', { request: title }), tone: 'ok' })
  }
  return (
    <Dialog title={title} onClose={onClose} footer={<Button onClick={onClose}>{word('close')}</Button>}>
      <IntentOutcome intent={intent} onSettled={settle} />
      <p>{t('open.sent')}</p>
    </Dialog>
  )
}

/** Leads back to requests of the person on the screen whose dialog is gone while nobody knows what the bank did. */
export function OpenRequests() {
  const t = useT(posting)
  const name = useNames()
  const { user } = useSession()
  const outcomes = useStore(openOutcomes())
  const shown = useStore(attended)
  const [chosen, choose] = useState<OpenOutcome>()
  const waiting = [...outcomes.values()].filter(({ userId, store }) => userId === user?.userId && !shown.has(store) && store.get().phase.at === 'UNKNOWN')
  // An approval and a rejection share the request of their record, so what was sent says which one it is.
  const titleOf = ({ operation, record, store }: OpenOutcome) => [name('op', store.get().sent?.operation ?? operation), ACCOUNT.test(record) ? formatAccountNo(record) : record.replaceAll('.', ' ')].filter(Boolean).join(' ')
  return (
    <div role="status" className={styles.storage} data-print="hide">
      {waiting.length > 0 && (
        <Notice
          tone="unknown"
          title={t('open.title', { count: waiting.length })}
          actions={waiting.map((outcome) => (
            <Button key={outcome.store.get().requestKey} onClick={() => choose(outcome)}>
              {t('open.show', { request: titleOf(outcome) })}
            </Button>
          ))}
        >
          <p>{t('open.body')}</p>
        </Notice>
      )}
      {chosen && <OpenRequestDialog title={titleOf(chosen)} outcome={chosen} onClose={() => choose(undefined)} />}
    </div>
  )
}
