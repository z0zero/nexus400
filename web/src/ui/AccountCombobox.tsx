import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { formatAccountNo } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { cx } from './cx'
import { TextInput, type ControlProps } from './Field'
import { Icon } from './icons'
import { StatusWord } from './StatusWord'
import { useAccount, useAccountOptions } from './useAccountOptions'
import styles from './AccountCombobox.module.css'

interface AccountComboboxProps extends ControlProps {
  label: string
  value: string
  onChange: (text: string) => void
  /** Leaves out the account already chosen on the other side. */
  except?: string
  onFocus?: () => void
  readOnly?: boolean
}

export function AccountCombobox({ label, value, onChange, except, onFocus, readOnly, ...control }: AccountComboboxProps) {
  const t = useT(common)
  const box = useAccountOptions(control.id, value, onChange, except)
  const { ref, onFocus: remember, ...inputProps } = box.inputProps
  return (
    <div className={styles.wrap}>
      <TextInput
        {...control}
        {...(readOnly ? {} : inputProps)}
        ref={ref}
        mono
        className={cx(!readOnly && styles.input)}
        readOnly={readOnly}
        value={value}
        placeholder={readOnly ? undefined : t('account.search')}
        onChange={(event) => box.type(event.target.value)}
        onFocus={() => {
          remember()
          onFocus?.()
        }}
      />
      {!readOnly && (
        <button
          type="button"
          className={styles.toggle}
          tabIndex={-1}
          aria-label={`${t('key.prompt')}: ${label}`}
          onMouseDown={(event) => {
            event.preventDefault()
            box.input.current?.focus()
            box.prompt()
          }}
        >
          <Icon name="down" />
        </button>
      )}
      {box.open && (
        <ul {...box.listProps} className={styles.list} aria-label={`${t('account.options')}: ${label}`}>
          {box.options.map((account, index) => (
            <li key={account.accountNo} {...box.optionProps(account, index)} className={styles.option}>
              <span className={styles.name}>{account.customerName}</span>
              <span className={styles.right}>{formatMoneyWithSymbol(account.availableBalance, account.currency)}</span>
              <span className={cx('mono', styles.second)}>{formatAccountNo(account.accountNo)}</span>
              <span className={cx(styles.second, styles.right)}>{account.status === 'ACTIVE' ? '' : <StatusWord code={account.status} />}</span>
            </li>
          ))}
          {box.options.length === 0 && (
            <li className={styles.empty} role="presentation">
              {box.loading ? t('loading') : t('account.none')}
            </li>
          )}
        </ul>
      )}
      <span className="visually-hidden" role="status">
        {box.open && !box.loading ? (box.options.length ? t('account.matches', { count: box.options.length }) : t('account.none')) : ''}
      </span>
    </div>
  )
}

/** Name and available balance of the chosen account, repeated under the field. */
export function AccountEcho({ text }: { text: string }) {
  const t = useT(common)
  const { data } = useAccount(text)
  if (!data) return ''
  return (
    <>
      {data.customerName}, {t('account.available', { amount: formatMoneyWithSymbol(data.availableBalance, data.currency) })}
      {data.status !== 'ACTIVE' && (
        <>
          {' '}
          <StatusWord code={data.status} />
        </>
      )}
    </>
  )
}
