import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useAccount, useAccountOptions } from '../useAccountOptions'
import { Field, type TerminalInputProps } from './parts'
import styles from './Terminal.module.css'

interface AccountFieldProps extends Omit<TerminalInputProps, 'width' | 'value' | 'onChange' | 'after' | 'popup'> {
  value: string
  onText: (text: string) => void
  except?: string
}

/** Account entry with an F4 prompt window. It reads the same query as the web form, so both show the same account. */
export function AccountField({ value, onText, except, onFocus, ...rest }: AccountFieldProps) {
  const t = useT(common)
  const box = useAccountOptions(rest.id, value, onText, except)
  const { data } = useAccount(value)
  const { onFocus: remember, ...inputProps } = box.inputProps
  return (
    <Field
      {...rest}
      {...(rest.readOnly ? {} : inputProps)}
      width={16}
      value={value}
      onChange={(event) => box.type(event.target.value)}
      onFocus={(event) => {
        remember()
        onFocus?.(event)
      }}
      after={data?.customerName ?? ''}
      popup={
        box.open && (
          <ul {...box.listProps} className={styles.window} aria-label={`${t('account.options')}: ${rest.label}`}>
            {box.options.map((account, index) => (
              <li key={account.accountNo} {...box.optionProps(account, index)} className={styles.choice}>
                <span>{formatAccountNo(account.accountNo)}</span>
                <span>{account.customerName}</span>
                <span>
                  {formatMoney(account.availableBalance, account.currency)} {account.currency}
                </span>
              </li>
            ))}
            {box.options.length === 0 && (
              <li role="presentation" className={styles.none}>
                {box.loading ? t('loading') : t('account.none')}
              </li>
            )}
          </ul>
        )
      }
    />
  )
}
