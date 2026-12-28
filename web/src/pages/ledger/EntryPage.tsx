import { glAccount, readBranchBooks } from '@/data/books'
import { useCollected } from '@/data/collect'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { ledger } from '@/i18n/ledger.id'
import { posting } from '@/i18n/posting.id'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { Button, ButtonRow } from '@/ui/Button'
import { FieldRow, TextInput } from '@/ui/Field'
import { tidyAmount } from '@/ui/MoneyInput'
import { PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { lengthOf, MAX_REASON } from '@/ui/posting/ReasonField'
import { usePolicy } from '@/ui/posting/usePolicy'
import { openJournal, useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { entryDesk } from './desk'
import styles from './Ledger.module.css'
import { checkEntry, emptyLine, entryLines, fieldOf, isUsed, MAX_LINES, payloadLines, startLines, STARTS, totalsOf, type EntryLineDraft } from './rules'
import { Totals, Voucher } from './Voucher'

const FORM = 'gl-entry'
/** The row appears with the next render, so the focus follows after it. */
const focusSoon = (field: string) => window.setTimeout(() => document.getElementById(`${FORM}-${field}`)?.focus())

export default function EntryPage() {
  const t = useT(ledger)
  const p = useT(posting)
  const { user } = useSession()
  const { data: books = [] } = useCollected('branch books', {}, readBranchBooks)
  const work = useWork({
    desk: entryDesk(user?.userId ?? ''),
    operation: 'GL_JOURNAL',
    tidy: (draft) => ({ ...draft, lines: draft.lines.map((line) => ({ ...line, debit: tidyAmount(line.debit, line.currency), credit: tidyAmount(line.credit, line.currency) })) }),
    payload: (draft) => ({ narrative: draft.narrative.trim(), lines: payloadLines(draft.lines) }),
    check: async (draft, client) => checkEntry(draft, await readBranchBooks(client, {}).catch(() => books)),
    onPosted: openJournal, // the policy always asks for approval, so this is only a safeguard
  })
  const { draft, change, errorOf, readOnly } = work
  const { narrative, lines } = draft
  const payload = payloadLines(lines)
  const totals = totalsOf(lines)
  const balanced = totals.length > 0 && totals.every(({ difference }) => isZero(difference))
  const complete = payload.length === lines.filter(isUsed).length && payload.every(({ gl }) => glAccount(gl)?.manual)
  const preview = balanced && complete ? entryLines(payload) : []
  const policy = usePolicy('GL_JOURNAL')

  const editLine = (index: number, next: Partial<EntryLineDraft>) => {
    // Leaving an amount reports it again. Only a real change may take the problems away.
    if ((Object.keys(next) as (keyof EntryLineDraft)[]).every((part) => next[part] === lines[index]![part])) return
    change({ lines: lines.map((line, position) => (position === index ? { ...line, ...next } : line)) })
  }
  const addLine = () => {
    if (readOnly || lines.length >= MAX_LINES) return
    change({ lines: [...lines, emptyLine(lines.at(-1)?.branch ?? '000')] })
    focusSoon(fieldOf(lines.length, 'gl'))
  }
  const removeLine = (index: number) => {
    change({ lines: lines.filter((_, position) => position !== index) })
    focusSoon(fieldOf(Math.max(index - 1, 0), 'gl'))
  }
  const start = (kind: keyof typeof STARTS) => {
    change({ narrative: narrative.trim() || t(`entry.start.${kind}.narrative`), lines: startLines(kind, '000') })
    focusSoon(fieldOf(0, 'debit'))
  }
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('entry.title')}
      code="NXGLB02"
      sub={t('entry.sub')}
      back="/ledger"
      resting={t('entry.message')}
      prompt={false}
      keys={readOnly ? [] : [{ key: 'F6', label: t('entry.add'), run: addLine }]}
      reviewLabel={t('entry.review')}
      review={{
        title: t('entry.reviewTitle'),
        post: p('submit'),
        policy,
        size: 'wide',
        facts: [
          { label: t('entry.narrative'), value: narrative.trim() },
          ...totals.map(({ currency, debit }) => ({ label: t('entry.reviewTotal', { currency }), value: <strong>{formatMoneyWithSymbol(debit, currency)}</strong> })),
        ],
        children: <PreviewEntries title={p('entries')} lines={preview} />,
      }}
      lines={
        <>
          <Voucher form={FORM} lines={lines} books={books} readOnly={readOnly} errorOf={errorOf} onChange={editLine} onRemove={removeLine} />
          {!readOnly && (
            <p className={styles.add}>
              <Button onClick={addLine}>{t('entry.add')}</Button>
            </p>
          )}
        </>
      }
      aside={
        <>
          <Totals totals={totals} />
          <PreviewEntries title={p('entries')} lines={preview} waiting={t('entry.waiting')} />
          <PolicyNote policy={policy} />
        </>
      }
    >
      {!readOnly && !lines.some(isUsed) && (
        <div className={styles.start} role="group" aria-labelledby="entry-start">
          <span id="entry-start">{t('entry.start')}</span>
          <ButtonRow>
            {(Object.keys(STARTS) as (keyof typeof STARTS)[]).map((kind) => (
              <Button key={kind} onClick={() => start(kind)}>
                {t(`entry.start.${kind}`)}
              </Button>
            ))}
          </ButtonRow>
        </div>
      )}
      <FieldRow id={`${FORM}-narrative`} label={t('entry.narrative')} error={errorOf('narrative')} hint={t('entry.narrative.hint', { left: Math.max(MAX_REASON - lengthOf(narrative), 0) })}>
        <TextInput id={`${FORM}-narrative`} hinted invalid={errorOf('narrative') !== undefined} readOnly={readOnly} value={narrative} onChange={({ target }) => change({ narrative: target.value })} />
      </FieldRow>
    </WorkPage>
  )
}
