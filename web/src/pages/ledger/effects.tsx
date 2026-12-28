import type { ApprovalDetail, PayloadOf } from '@/data/contract'
import { completeLines } from '@/data/posting'
import { useT } from '@/i18n/core'
import { ledger } from '@/i18n/ledger.id'
import { JournalEntries } from '@/pages/journal/lines'
import { Facts } from '@/ui/Facts'
import { Section } from '@/ui/Sheet'
import { entryLines } from './rules'

/** The journal an approval posts, with the lines the system adds between branches. */
export function JournalEffect({ payload }: { payload: ApprovalDetail['payload'] }) {
  const t = useT(ledger)
  const { narrative, lines } = payload as unknown as PayloadOf<'GL_JOURNAL'>
  return (
    <>
      <Section title={t('entry.title')}>
        <Facts items={[{ label: t('entry.narrative'), value: narrative, wide: true }]} />
      </Section>
      <Section title={t('entry.effect')} flush>
        <JournalEntries title={t('entry.effect')} lines={completeLines(entryLines(lines))} />
      </Section>
    </>
  )
}
