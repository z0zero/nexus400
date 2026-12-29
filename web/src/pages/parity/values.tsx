import { batch } from '@/i18n/batch.id'
import { useLanguage, useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { parity } from '@/i18n/parity.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate } from '@/lib/format'
import { formatDecimal, formatMoney } from '@/lib/money'
import { cx } from '@/ui/cx'
import { StatusWord } from '@/ui/StatusWord'
import { common } from '@/i18n/common.id'
import type { Value } from './document'
import styles from './Parity.module.css'

type Answer = Extract<Value, { kind: 'answer' }>['answer']

/** The word of a status, then what refused the step, whether the result was stored, the journal it left, its dates and its result fields. */
function AnswerValue({ status, error, field, replayed, businessDate, auditDate, counts, journal, result }: Answer) {
  const t = useT(parity)
  const language = useLanguage()
  const text = useText()
  const word = useT(common)
  if (counts)
    return (
      <>
        {Object.entries(counts).map(([key, count]) => {
          const [code = '', detail] = key.split(':')
          return (
            <span key={key} className={styles.answer}>
              <StatusWord code={code} word={t('step.counts', { count, status: word(`status.${code}` as 'status.POSTED') })} />
              {detail && <span className={styles.detail}>{detail === 'replayed' ? t('step.replayed') : <Refusal symbol={detail} text={text(errorText(detail))} />}</span>}
            </span>
          )
        })}
      </>
    )
  const more = [
    replayed && t('step.replayed'),
    journal && t('step.journal', { label: journal }),
    businessDate && formatDate(businessDate, language),
    auditDate && auditDate !== businessDate && t('step.audit', { date: formatDate(auditDate, language) }),
  ]
  return (
    <span className={styles.answer}>
      {status !== undefined && <StatusWord code={status} />}
      {error && <span className={styles.detail}><Refusal symbol={error} text={text(errorText(error))} /></span>}
      {field && <span className={styles.detail}>{t('step.field')} <span className="mono">{field}</span></span>}
      <span className={styles.detail}>{more.filter(Boolean).join(', ')}</span>
      {result && <span className={cx(styles.detail, styles.digest)}>{t('step.result')} <span className="mono">{result.join(', ')}</span></span>}
    </span>
  )
}

const Refusal = ({ symbol, text }: { symbol: string; text: string }) => (
  <>
    {text} <span className="mono">{symbol}</span>
  </>
)

/** Items are lists of codes, accounts, dates and amounts joined by colons, such as TELLER01:100000000.00. */
function useItem(): (item: string) => string {
  const language = useLanguage()
  return (item) =>
    item
      .split(':')
      .map((part) => (/^-?\d+\.\d{2}$/.test(part) ? formatDecimal(part, 0) : /^\d{4}-\d{2}-\d{2}$/.test(part) ? formatDate(part, language) : formatAccountNo(part)))
      .join(', ')
}

/** The state of a batch step with what it handled and posted. */
function BatchStepValue({ status, items, journals }: Extract<Value, { kind: 'batchStep' }>) {
  const t = useT(parity)
  const steps = useT(batch)
  return (
    <span className={styles.answer}>
      {status === 'PENDING' ? <StatusWord code="DRAFT" word={steps('status.PENDING')} /> : <StatusWord code={status} />}
      <span className={styles.detail}>{t('batch.counts', { items, journals })}</span>
    </span>
  )
}

/** One value of a normalised document, as a bank writes it. */
export function ValueText({ value }: { value: Value }) {
  const language = useLanguage()
  const word = useT(common)
  const name = useNames()
  const item = useItem()
  if (value.kind === 'answer') return <AnswerValue {...value.answer} />
  if (value.kind === 'batchStep') return <BatchStepValue {...value} />
  if (value.kind === 'money') return <span className="nowrap">{value.side && `${word(value.side === 'D' ? 'debit' : 'credit')} `}{formatMoney(value.amount, value.currency)}{value.currency !== 'IDR' && ` ${value.currency}`}</span>
  if (value.kind === 'date') return formatDate(value.text, language)
  if (value.kind === 'rate') return `${formatDecimal(value.text, 2)}%`
  if (value.kind === 'text') return value.text
  if (value.kind === 'item') return <span className={styles.digest}>{item(value.text)}</span>
  // Codes that the application has a word for: a restriction, a state of the day or a status.
  const known = [name('restriction', value.text), name('day', value.text)].find((text) => text !== value.text)
  return known ?? <StatusWord code={value.text} />
}
