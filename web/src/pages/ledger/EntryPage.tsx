import { useState } from 'react'
import { glAccount, readBranchBooks } from '@/data/books'
import { useCollected } from '@/data/collect'
import { useBank } from '@/data/context'
import { showResult, useDesk } from '@/data/desk'
import { completeLines } from '@/data/posting'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { ledger } from '@/i18n/ledger.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { formatMoney, isZero } from '@/lib/money'
import { goBack } from '@/lib/router'
import { JournalEntries } from '@/pages/journal/lines'
import { Button, ButtonRow } from '@/ui/Button'
import { Entries } from '@/ui/Entries'
import { FieldRow, TextInput } from '@/ui/Field'
import { EffectNote, FormSheet } from '@/ui/FormSheet'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { tidyAmount } from '@/ui/MoneyInput'
import { ReviewDialog } from '@/ui/ReviewDialog'
import { Page } from '@/ui/Sheet'
import { useIntentMessage } from '@/ui/useIntentMessage'
import { entryDesk } from './desk'
import { checkEntry, emptyLine, entryLines, fieldId, isUsed, MAX_LINES, MAX_NARRATIVE, NARRATIVE, payloadLines, startLines, STARTS, totalsOf, type EntryLineDraft, type Problem } from './rules'
import { Totals, Voucher } from './Voucher'
import styles from './Ledger.module.css'

const FORM = 'gl-entry'

export default function EntryPage() {
  const t = useT(ledger)
  const word = useT(common)
  const text = useText()
  const { client } = useBank()
  const { draft, change, clear, intent, readOnly } = useDesk(entryDesk)
  const { data: books = [] } = useCollected('branch books', {}, readBranchBooks)
  const [found, setFound] = useState<readonly Problem[]>([])
  const [attempt, setAttempt] = useState(0)
  const { narrative, lines } = draft

  const payload = payloadLines(lines)
  const totals = totalsOf(lines)
  const balanced = totals.length > 0 && totals.every(({ difference }) => isZero(difference))
  const complete = payload.length === lines.filter(isUsed).length && payload.every(({ gl }) => glAccount(gl)?.manual)
  const preview = balanced && complete ? completeLines(entryLines(payload)) : []
  const problems = found.map((problem) => ({ field: problem.field, text: text(problem.text) }))

  // A correction can settle several problems at once, so they all go until the next review.
  const edit = (next: Partial<typeof draft>) => {
    change(next)
    if (!readOnly) setFound([])
  }
  const editLine = (index: number, next: Partial<EntryLineDraft>) => {
    // Leaving an amount reports it again. Only a real change may take the problems away.
    if ((Object.keys(next) as (keyof EntryLineDraft)[]).every((part) => next[part] === lines[index]![part])) return
    edit({ lines: lines.map((line, position) => (position === index ? { ...line, ...next } : line)) })
  }
  const addLine = () => {
    if (readOnly || lines.length >= MAX_LINES) return
    edit({ lines: [...lines, emptyLine(lines.at(-1)?.branch ?? '000')] })
    window.setTimeout(() => document.getElementById(fieldId(lines.length, 'gl'))?.focus())
  }
  const removeLine = (index: number) => {
    edit({ lines: lines.filter((_, position) => position !== index) })
    window.setTimeout(() => document.getElementById(fieldId(Math.max(index - 1, 0), 'gl'))?.focus())
  }
  const start = (kind: keyof typeof STARTS) => {
    edit({ narrative: t(`entry.start.${kind}.narrative`), lines: startLines(kind, '000') })
    window.setTimeout(() => document.getElementById(fieldId(0, 'debit'))?.focus())
  }
  const review = async () => {
    if (readOnly) return
    // Enter submits without leaving the field, so the amounts are grouped here.
    const tidy = lines.map((line) => ({ ...line, debit: tidyAmount(line.debit, line.currency), credit: tidyAmount(line.credit, line.currency) }))
    change({ lines: tidy })
    const now = checkEntry({ narrative, lines: tidy }, await readBranchBooks(client, {}).catch(() => books))
    setFound(now)
    setAttempt((count) => count + 1)
    if (now.length === 0) intent.setPhase({ at: 'REVIEW' })
  }
  const send = async () => showResult(await intent.send('GL_JOURNAL', { narrative: narrative.trim(), lines: payload }))

  useKeys([
    ...(readOnly ? [] : [{ key: 'F6' as const, label: t('entry.add'), run: addLine }]),
    { key: 'F12', label: word('key.cancel'), run: () => goBack('/ledger') },
  ])
  usePageMessage(useIntentMessage(intent.phase, { text: t('entry.message') }, problems))
  usePrimaryAction(intent.locked ? undefined : { label: t('entry.review'), form: FORM })

  const errorOf = (field: string) => problems.find((problem) => problem.field === field)?.text
  const narrativeError = errorOf(NARRATIVE)
  const used = lines.filter(isUsed).length
  return (
    <Page title={t('entry.title')} code="NXGLB02" sub={t('entry.sub')} tools={!intent.locked && (narrative || used > 0) ? <Button onClick={() => (clear(), setFound([]))}>{word('form.clear')}</Button> : undefined}>
      <IntentOutcome intent={intent} onSettled={showResult} refused={word('send.refused')} />
      <FormSheet
        id={FORM}
        onSubmit={() => void review()}
        problems={problems}
        attempt={attempt}
        fields={
          <>
            {!readOnly && used === 0 && (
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
            <FieldRow id={NARRATIVE} label={t('entry.narrative')} error={narrativeError} hint={t('entry.narrative.hint', { left: Math.max(MAX_NARRATIVE - [...narrative.trim()].length, 0) })}>
              <TextInput id={NARRATIVE} hinted invalid={Boolean(narrativeError)} readOnly={readOnly} value={narrative} onChange={({ target }) => edit({ narrative: target.value })} />
            </FieldRow>
          </>
        }
        lines={
          <>
            <Voucher lines={lines} books={books} readOnly={readOnly} errorOf={errorOf} onChange={editLine} onRemove={removeLine} />
            {!readOnly && (
              <p className={styles.add}>
                <Button onClick={addLine}>{t('entry.add')}</Button>
              </p>
            )}
          </>
        }
        effect={
          <>
            <Totals totals={totals} />
            {preview.length > 0 ? <JournalEntries title={t('entry.effect')} lines={preview} /> : <Entries title={t('entry.effect')} currency="IDR" lines={[]} waiting={t('entry.waiting')} />}
            <EffectNote>{word('send.approval')}</EffectNote>
          </>
        }
      />
      <ReviewDialog
        title={t('entry.reviewTitle')}
        phase={intent.phase.at}
        submit={t('request.send')}
        note={word('send.approval')}
        onSubmit={() => void send()}
        onChange={() => intent.setPhase({ at: 'DRAFT' })}
        facts={[
          { label: t('entry.narrative'), value: narrative.trim() },
          ...totals.map(({ currency, debit }) => ({ label: t('entry.reviewTotal', { currency }), value: <strong>{formatMoney(debit, currency)}</strong> })),
        ]}
      >
        <JournalEntries title={t('entry.effect')} lines={preview} />
      </ReviewDialog>
    </Page>
  )
}
