import type { Example, ExampleStep, RuleBody } from '@/data/rules'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { errorEntry } from '@/i18n/errors'
import { rules } from '@/i18n/rules.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate } from '@/lib/format'
import { formatDecimal, formatMoney, formatMoneyWithSymbol } from '@/lib/money'
import { cx } from '@/ui/cx'
import { Entries } from '@/ui/Entries'
import { StatusWord } from '@/ui/StatusWord'
import styles from './Rules.module.css'

function Answer({ status, error }: { status: string; error?: string | null }) {
  const language = useLanguage()
  const entry = error ? errorEntry(error) : undefined
  return (
    <>
      <StatusWord code={status} />
      {entry && (
        <p className={styles.quiet}>
          <span className="mono">{entry.code}</span> {entry[language]}
        </p>
      )}
    </>
  )
}

/** The request in words, who sent it, and what the bank answered. */
function Step({ step, number }: { step: ExampleStep; number: number }) {
  const t = useT(rules)
  const name = useNames()
  const { users } = useSession()
  const { operation, actor, channel, amount, currency, repeat, fault, status, error, replayed, counts } = step
  const user = users.find(({ userId }) => userId === actor)
  const who = user ? `${user.name}, ${name('role', user.role)}` : actor === 'SYSTEM' ? t('example.batch') : actor
  return (
    <li className={styles.step}>
      <span className={styles.number} aria-hidden="true">
        {number}
      </span>
      <div>
        <p>
          {name('op', operation)}
          {amount && currency && <strong className={styles.amount}> {formatMoneyWithSymbol(amount, currency)}</strong>}
        </p>
        <p className={styles.quiet}>{[repeat && t('example.repeat', { count: repeat }), who, channel !== 'TELLER' && name('channel', channel)].filter(Boolean).join(', ')}</p>
        {fault && <p className={styles.quiet}>{t(`example.fault.${fault}` as 'example.fault.BEFORE_COMMIT')}</p>}
      </div>
      <div>
        {status && <Answer status={status} error={error} />}
        {replayed && <p className={styles.quiet}>{t('example.replayed')}</p>}
        {Object.entries(counts ?? {}).map(([answer, count]) => {
          const [code = '', symbol] = answer.split(':')
          return (
            <div key={answer} className={styles.counted}>
              <span className={styles.times}>{t('example.count', { count })}</span>
              <div>
                <Answer status={code} error={symbol} />
              </div>
            </div>
          )
        })}
      </div>
    </li>
  )
}

const SIGNS: Readonly<Record<string, string>> = { '*': '\u00d7', '-': '\u2212', ',': ';' }
/** A name of several words stands apart from its brackets, a short one does not. */
const named = (name: string) => (name.includes(' ') ? `${name} ` : name)
const isName = (term: string) => /^[a-z]/.test(term)

/** A calculation as a person writes it: round(1.233 × 10 / 100). The decimal comma leaves the semicolon to part the arguments. */
export function writeTerms(terms: readonly string[], word: (name: string) => string): string {
  return terms
    .map((term, index) => {
      const before = terms[index - 1]
      const joined = before === undefined || before === '(' || term === ')' || term === ',' || (term === '(' && isName(before))
      const text = /^\d/.test(term) ? formatDecimal(term, 0) : isName(term) ? named(word(term)) : (SIGNS[term] ?? term)
      return joined ? text : ` ${text}`
    })
    .join('')
}

function Work({ work, texts }: { work: NonNullable<Example['work']>; texts: readonly string[] }) {
  const t = useT(rules)
  return (
    <dl className={styles.work}>
      {work.map(({ terms, result }, index) => (
        <div key={index}>
          <dt>{texts[index]}</dt>
          <dd>
            {writeTerms(terms, (name) => t(`work.${name}` as 'work.round'))} = <strong>{formatDecimal(result, 0)}</strong>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** The contract scenario of the rule: who asked what, the answers, the journal, and the calculation behind the figures. */
export function ExampleView({ example, work }: { example: Example; work: RuleBody['work'] }) {
  const t = useT(rules)
  const name = useNames()
  const language = useLanguage()
  const { steps, journal, gl } = example
  const currencies = [...new Set(journal?.lines.map(({ currency }) => currency))]
  return (
    <div className={styles.example}>
      <ol className={styles.steps} aria-label={t('example.steps')}>
        {steps.map((step, index) => (
          <Step key={step.id} step={step} number={index + 1} />
        ))}
      </ol>
      {example.work && (
        <div>
          <h3 className={styles.heading}>{t('work')}</h3>
          <Work work={example.work} texts={work[language]} />
        </div>
      )}
      {journal && (
        <div>
          <h3 className={styles.heading}>{t('example.journal', { date: formatDate(journal.businessDate, language) })}</h3>
          {currencies.map((currency) => (
            <Entries
              key={currency}
              title={name('txn', journal.txnCode)}
              currency={currency}
              lines={journal.lines
                .filter((line) => line.currency === currency)
                .map(({ accountNo, gl: code, branch, drCr, amount }, index) => ({ id: String(index), name: name('gl', code), detail: accountNo ? t('example.account', { number: formatAccountNo(accountNo) }) : `GL ${code}, ${name('branch', branch)}`, drCr, amount }))}
            />
          ))}
        </div>
      )}
      {gl && gl.length > 0 && (
        <div>
          <h3 className={styles.heading}>{t('example.balances')}</h3>
          <table className={styles.balances}>
            <caption className="visually-hidden">{t('example.balances')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('example.gl')}</th>
                <th scope="col">{t('example.branch')}</th>
                <th scope="col" className={styles.end}>
                  {t('example.balance')}
                </th>
              </tr>
            </thead>
            <tbody>
              {gl.map(({ gl: code, branch, currency, balance }) => (
                <tr key={`${code} ${branch} ${currency}`}>
                  <th scope="row">
                    {name('gl', code)} <span className="mono">{code}</span>
                  </th>
                  <td>{name('branch', branch)}</td>
                  <td className={cx(styles.end, 'nowrap')}>
                    {formatMoney(balance, currency)} {currency}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
