import { useState } from 'react'
import { showResult, useDesk } from '@/data/desk'
import { useRead } from '@/data/query'
import { useLanguage, useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { fx } from '@/i18n/fx.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { goBack } from '@/lib/router'
import { Button } from '@/ui/Button'
import { FieldRow, Select, TextInput } from '@/ui/Field'
import { EffectNote, FormSheet } from '@/ui/FormSheet'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { ReviewDialog } from '@/ui/ReviewDialog'
import { Page } from '@/ui/Sheet'
import { useIntentMessage } from '@/ui/useIntentMessage'
import { Comparison } from './Comparison'
import { rateDesk } from './desk'
import { checkRate, CURRENCIES, rateOf, rateText, SIDES, tidyRate, type Problem, type RateField } from './rules'
import styles from './Fx.module.css'

const FORM = 'fx-rate'
const idOf = (field: RateField) => `fx-rate-${field}`

export default function RatePage() {
  const t = useT(fx)
  const word = useT(common)
  const text = useText()
  const language = useLanguage()
  const { draft, change, clear, intent, readOnly } = useDesk(rateDesk)
  const { data: day } = useRead('system/business-day', {})
  const { data: rates } = useRead('fx/rates', {})
  const { data: history } = useRead('fx/rates/history', { size: 200 })
  const [found, setFound] = useState<readonly Problem<RateField>[]>([])
  const [attempt, setAttempt] = useState(0)

  const businessDate = day?.businessDate ?? ''
  const wanted = rateOf(draft, businessDate)
  const inUse = rates?.items.find(({ currency }) => currency === draft.currency)
  const replaced = wanted && history?.items.find(({ currency, rateDate }) => currency === wanted.currency && rateDate === wanted.rateDate)
  const onlyHistory = wanted && inUse && inUse.rateDate > wanted.rateDate
  const effects = wanted && [
    replaced && t('set.effect.replace', { currency: wanted.currency, date: formatDate(wanted.rateDate, language) }),
    onlyHistory ? t('set.effect.history', { date: formatDate(inUse.rateDate, language) }) : !replaced && t('set.effect.new'),
  ].filter(Boolean)

  const problems = found.map((problem) => ({ field: idOf(problem.field), text: text(problem.text) }))
  const errorOf = (field: RateField) => problems.find((problem) => problem.field === idOf(field))?.text
  const edit = (next: Partial<typeof draft>) => {
    change(next)
    setFound((current) => current.filter(({ field }) => !(field in next)))
  }
  const review = () => {
    if (readOnly) return
    change({ buy: tidyRate(draft.buy), mid: tidyRate(draft.mid), sell: tidyRate(draft.sell) })
    const problemsNow = checkRate(draft, businessDate)
    setFound(problemsNow)
    setAttempt((count) => count + 1)
    if (problemsNow.length === 0) intent.setPhase({ at: 'REVIEW' })
  }
  const send = async () => {
    if (wanted) showResult(await intent.send('FX_RATE_SET', wanted))
  }

  useKeys([{ key: 'F12', label: word('key.cancel'), run: () => goBack('/fx') }])
  usePageMessage(useIntentMessage(intent.phase, { text: t('set.message') }, problems))
  usePrimaryAction(intent.locked ? undefined : { label: t('set.review'), form: FORM })

  const rateField = (side: (typeof SIDES)[number], hint?: string) => (
    <FieldRow id={idOf(side)} label={t(`set.${side}`)} error={errorOf(side)} hint={errorOf(side) ? undefined : hint}>
      <TextInput
        id={idOf(side)}
        hinted={!errorOf(side) && hint !== undefined}
        invalid={Boolean(errorOf(side))}
        readOnly={readOnly}
        numeric
        inputMode="decimal"
        value={draft[side]}
        placeholder={inUse && rateText(inUse[side])}
        onChange={(event) => edit({ [side]: event.target.value })}
        onBlur={() => change({ [side]: tidyRate(draft[side]) })}
      />
    </FieldRow>
  )
  const effect = wanted && (
    <>
      <Comparison before={inUse} after={wanted} />
      {effects?.map((line) => <p key={String(line)} className={styles.help}>{line}</p>)}
    </>
  )
  return (
    <Page title={t('set.title')} code="NXFXD03" sub={t('set.sub')} tools={!intent.locked && (draft.currency || draft.mid) ? <Button onClick={clear}>{word('form.clear')}</Button> : undefined}>
      <IntentOutcome intent={intent} onSettled={showResult} refused={word('send.refused')} />
      <FormSheet
        id={FORM}
        onSubmit={review}
        problems={problems}
        attempt={attempt}
        fields={
          <>
            <FieldRow id={idOf('currency')} label={t('set.currency')} error={errorOf('currency')}>
              <Select id={idOf('currency')} invalid={Boolean(errorOf('currency'))} disabled={readOnly} value={draft.currency} onChange={(event) => edit({ currency: event.target.value })}>
                <option value="">{t('set.currency.choose')}</option>
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}, {t(`currency.${code}`)}
                  </option>
                ))}
              </Select>
            </FieldRow>
            <FieldRow id={idOf('rateDate')} label={t('set.date')} error={errorOf('rateDate')} hint={errorOf('rateDate') ? undefined : t('set.date.hint')}>
              <TextInput id={idOf('rateDate')} type="date" hinted={!errorOf('rateDate')} invalid={Boolean(errorOf('rateDate'))} readOnly={readOnly} max={businessDate} value={draft.rateDate || businessDate} onChange={(event) => edit({ rateDate: event.target.value })} />
            </FieldRow>
            {rateField('buy', t('set.buy.hint'))}
            {rateField('mid')}
            {rateField('sell', t('set.sell.hint'))}
          </>
        }
        effect={
          <>
            {effect ?? <p className={styles.help}>{t('set.waiting')}</p>}
            <EffectNote>{word('send.approval')}</EffectNote>
          </>
        }
      />
      {wanted && (
        <ReviewDialog
          title={t('set.reviewTitle')}
          phase={intent.phase.at}
          submit={t('request.send')}
          note={word('send.approval')}
          onSubmit={() => void send()}
          onChange={() => intent.setPhase({ at: 'DRAFT' })}
          facts={[
            { label: t('set.currency'), value: `${wanted.currency}, ${t(`currency.${wanted.currency as (typeof CURRENCIES)[number]}`)}` },
            { label: t('set.date'), value: formatDate(wanted.rateDate, language) },
          ]}
        >
          {effect}
        </ReviewDialog>
      )}
    </Page>
  )
}
