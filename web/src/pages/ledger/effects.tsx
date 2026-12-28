import type { ApprovalDetail, PayloadOf } from '@/data/contract'
import { useT } from '@/i18n/core'
import { ledger } from '@/i18n/ledger.id'
import { EffectSection } from '@/ui/posting/EffectSection'
import { entryLines } from './rules'

/** The journal an approval posts, with the lines the system adds between branches. */
export function JournalEffect({ approval }: { approval: ApprovalDetail }) {
  const t = useT(ledger)
  const { narrative, lines } = approval.payload as unknown as PayloadOf<'GL_JOURNAL'>
  return <EffectSection facts={[{ label: t('entry.narrative'), value: narrative }]} lines={entryLines(lines)} />
}
