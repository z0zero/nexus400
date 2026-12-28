import type { JournalDetail } from '@/data/contract'
import { useRecordIntent } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { journal } from '@/i18n/journal.id'
import { posting } from '@/i18n/posting.id'
import { AlreadyAsked } from '@/ui/posting/AlreadyAsked'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { ReasonField, useReason } from '@/ui/posting/ReasonField'
import { contra, JournalEntries } from './lines'

const REASON = 'reversal-reason'

export function ReversalDialog({ transaction, onClose }: { transaction: JournalDetail; onClose: () => void }) {
  const t = useT(journal)
  const p = useT(posting)
  const intent = useRecordIntent('REVERSAL', transaction.reference)
  const reason = useReason(REASON)
  const { reference } = transaction
  return (
    <CommandDialog
      title={t('reverse.title', { reference })}
      operation="REVERSAL"
      intent={intent}
      submit={t('reverse')}
      intro={
        <>
          <p>{t('reverse.body')}</p>
          <AlreadyAsked operation="REVERSAL" field="reference" number={reference} />
        </>
      }
      effect={<JournalEntries title={p('entries')} lines={contra(transaction.lines)} />}
      payload={() => {
        const why = reason.read()
        return why ? { reference, reason: why } : undefined
      }}
      onClose={onClose}
    >
      <ReasonField id={REASON} reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}
