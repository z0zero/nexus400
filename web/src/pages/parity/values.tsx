import { useLanguage, useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { parity } from '@/i18n/parity.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate } from '@/lib/format'
import { formatDecimal, formatMoney } from '@/lib/money'
import { StatusWord } from '@/ui/StatusWord'
import { common } from '@/i18n/common.id'
import type { Value } from './document'
import styles from './Parity.module.css'

type Answer = Extract<Value, { kind: 'answer' }>

/** The word of a status, then what refused the step, whether the result was stored, and the journal it left. */
function AnswerValue({ status, error, replayed, counts, journal }: Answer) {
  const t = useT(parity)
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
  const more = [replayed && t('step.replayed'), journal && t('step.journal', { label: journal })].filter(Boolean).join(', ')
  return (
    <span className={styles.answer}>
      {status !== undefined && <StatusWord code={status} />}
      {error && <span className={styles.detail}><Refusal symbol={error} text={text(errorText(error))} /></span>}
      {more && <span className={styles.detail}>{more}</span>}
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

/** One value of a normalised document, as a bank writes it. */
export function ValueText({ value }: { value: Value }) {
  const language = useLanguage()
  const word = useT(common)
  const name = useNames()
  const item = useItem()
  if (value.kind === 'answer') return <AnswerValue {...value} />
  if (value.kind === 'money') return <span className="nowrap">{value.side && `${word(value.side === 'D' ? 'debit' : 'credit')} `}{formatMoney(value.amount, value.currency)}{value.currency !== 'IDR' && ` ${value.currency}`}</span>
  if (value.kind === 'date') return formatDate(value.text, language)
  if (value.kind === 'rate') return `${formatDecimal(value.text, 2)}%`
  if (value.kind === 'item') return <span className={styles.digest}>{item(value.text)}</span>
  // Codes that the application has a word for: a restriction, a state of the day or a status.
  const known = [name('restriction', value.text), name('day', value.text)].find((text) => text !== value.text)
  return known ?? <StatusWord code={value.text} />
}
