import { balanceIn, BRANCHES, CURRENCIES, GL_ACCOUNTS, glAccount, type TrialBalance } from '@/data/books'
import { useT } from '@/i18n/core'
import { ledger } from '@/i18n/ledger.id'
import { useNames } from '@/i18n/useNames'
import { formatMoney, formatMoneyWithSymbol, fromMinor, isZero, subtract } from '@/lib/money'
import { Button } from '@/ui/Button'
import { cx } from '@/ui/cx'
import { errorId, hintId, Select } from '@/ui/Field'
import { MoneyInput } from '@/ui/MoneyInput'
import { postingBranch } from '@/ui/posting/lines'
import { StatusWord } from '@/ui/StatusWord'
import { closedReason, fieldOf, VAULT, type CurrencyTotal, type EntryLineDraft } from './rules'
import { useSided } from './Sided'
import styles from './Voucher.module.css'

interface VoucherProps {
  /** Id of the form around it. */
  form: string
  lines: readonly EntryLineDraft[]
  books: readonly TrialBalance[]
  readOnly: boolean
  errorOf: (field: string) => string | undefined
  onChange: (index: number, next: Partial<EntryLineDraft>) => void
  onRemove: (index: number) => void
}

/** Parts of a line that can be wrong. */
const PARTS = ['gl', 'debit', 'credit'] as const

/** What the chosen account holds now, or why it takes no entry by hand. */
function useLineNote(books: readonly TrialBalance[]): (line: EntryLineDraft) => string {
  const t = useT(ledger)
  const sided = useSided()
  return ({ gl, branch, currency }) => {
    const account = glAccount(gl)
    if (!account) return ''
    const closed = closedReason(gl)
    if (closed) return t(closed)
    if (books.length === 0) return ''
    const balance = fromMinor(balanceIn(books, postingBranch(gl, branch), gl, currency))
    if (gl === VAULT) return t('entry.balance.vault', { amount: formatMoneyWithSymbol(balance, currency) })
    return t(account.centralised ? 'entry.central' : 'entry.balance', { amount: sided(balance, currency) })
  }
}

/** The lines of a journal as on a paper voucher: one row each, debit and credit in their own columns. */
export function Voucher({ form, lines, books, readOnly, errorOf, onChange, onRemove }: VoucherProps) {
  const t = useT(ledger)
  const name = useNames()
  const noteOf = useLineNote(books)
  const option = (code: string) => (
    <option key={code} value={code}>
      {code} {name('gl', code)}
    </option>
  )
  return (
    <div className={styles.voucher}>
      <div className={cx(styles.line, styles.head)} aria-hidden="true">
        <span />
        <span>{t('entry.gl')}</span>
        <span>{t('entry.branch')}</span>
        <span>{t('entry.currency')}</span>
        <span className={styles.end}>{t('entry.debit')}</span>
        <span className={styles.end}>{t('entry.credit')}</span>
        <span />
      </div>
      {lines.map((line, index) => {
        const number = index + 1
        const id = (part: keyof EntryLineDraft) => `${form}-${fieldOf(index, part)}`
        const problem = (part: keyof EntryLineDraft) => errorOf(fieldOf(index, part))
        const errors = PARTS.flatMap((part) => problem(part) ?? [])
        // The refusal of the vault already names what it holds.
        const note = line.gl === VAULT && problem('credit') ? '' : noteOf(line)
        const label = (part: 'branch' | 'gl' | 'currency' | 'debit' | 'credit') => (
          <label className={styles.label} htmlFor={id(part)}>
            {t(`entry.${part}`)}
          </label>
        )
        const money = (part: 'debit' | 'credit', other: 'debit' | 'credit') => (
          <div className={styles.field} data-part={part}>
            {label(part)}
            <MoneyInput id={id(part)} invalid={problem(part) !== undefined} readOnly={readOnly} currency={line.currency} value={line[part]} onChange={(value) => onChange(index, value.trim() ? { [part]: value, [other]: '' } : { [part]: value })} />
          </div>
        )
        return (
          <fieldset key={index} className={styles.line}>
            <legend className="visually-hidden">{t('entry.line', { number })}</legend>
            <span className={styles.number} aria-hidden="true">
              <span className={styles.word}>{t('entry.line', { number })}</span>
              <span className={styles.digit}>{number}</span>
            </span>
            <div className={styles.field} data-part="gl">
              {label('gl')}
              <Select id={id('gl')} invalid={problem('gl') !== undefined} hinted={note !== ''} disabled={readOnly} value={line.gl} onChange={({ target }) => onChange(index, { gl: target.value })}>
                <option value="">{t('entry.gl.choose')}</option>
                <optgroup label={t('entry.gl.open')}>{GL_ACCOUNTS.filter(({ manual }) => manual).map(({ code }) => option(code))}</optgroup>
                <optgroup label={t('entry.gl.closed')}>{GL_ACCOUNTS.filter(({ manual }) => !manual).map(({ code }) => option(code))}</optgroup>
              </Select>
            </div>
            <div className={styles.field} data-part="branch">
              {label('branch')}
              <Select id={id('branch')} disabled={readOnly} value={line.branch} onChange={({ target }) => onChange(index, { branch: target.value })}>
                {BRANCHES.map((code) => (
                  <option key={code} value={code}>
                    {code} {name('branch', code)}
                  </option>
                ))}
              </Select>
            </div>
            <div className={styles.field} data-part="currency">
              {label('currency')}
              <Select id={id('currency')} disabled={readOnly} value={line.currency} onChange={({ target }) => onChange(index, { currency: target.value })}>
                {CURRENCIES.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </Select>
            </div>
            {money('debit', 'credit')}
            {money('credit', 'debit')}
            <span className={styles.remove}>
              {lines.length > 2 && !readOnly && (
                <Button look="quiet" aria-label={t('entry.remove', { number })} onClick={() => onRemove(index)}>
                  {t('entry.remove.short')}
                </Button>
              )}
            </span>
            {(note || errors.length > 0) && (
              <div className={styles.note}>
                {PARTS.map(
                  (part) =>
                    problem(part) && (
                      <p key={part} id={errorId(id(part))} className={styles.error}>
                        {problem(part)}
                      </p>
                    ),
                )}
                {note && (
                  <p id={hintId(id('gl'))} className={cx(closedReason(line.gl) && styles.closed)}>
                    {note}
                  </p>
                )}
              </div>
            )}
          </fieldset>
        )
      })}
    </div>
  )
}

/** Debits against credits per currency, while the lines are typed. */
export function Totals({ totals }: { totals: readonly CurrencyTotal[] }) {
  const t = useT(ledger)
  if (totals.length === 0) return <p className={styles.waiting}>{t('entry.totals.waiting')}</p>
  return (
    <table className={styles.totals}>
      <caption className="visually-hidden">{t('entry.totals.note')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('entry.totals')}</th>
          <th scope="col">{t('entry.debit')}</th>
          <th scope="col">{t('entry.credit')}</th>
          <th scope="col">{t('proof.state')}</th>
        </tr>
      </thead>
      <tbody>
        {totals.map(({ currency, debit, credit, difference }) => {
          const balanced = isZero(difference)
          const higher = difference.startsWith('-') ? 'C' : 'D'
          const amount = formatMoney(higher === 'C' ? subtract('0.00', difference) : difference, currency)
          return (
            <tr key={currency}>
              <th scope="row">{currency}</th>
              <td>{formatMoney(debit, currency)}</td>
              <td>{formatMoney(credit, currency)}</td>
              <td>
                <StatusWord code={balanced ? 'PASS' : 'OPEN'} word={balanced ? t('proof.ok') : t(`entry.totals.off.${higher}`, { amount })} />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
