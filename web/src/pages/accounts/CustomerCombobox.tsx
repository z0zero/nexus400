import { useState } from 'react'
import type { Customer } from '@/data/contract'
import { useRead } from '@/data/query'
import { accounts } from '@/i18n/accounts.id'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { cx } from '@/ui/cx'
import { TextInput, type ControlProps } from '@/ui/Field'
import { Icon } from '@/ui/icons'
import { StatusWord } from '@/ui/StatusWord'
import { namingOf } from '@/ui/useAccountOptions'
import { useCombobox } from '@/ui/useCombobox'
import styles from '@/ui/AccountCombobox.module.css'

interface CustomerComboboxProps extends ControlProps {
  label: string
  value: string
  onChange: (text: string) => void
  readOnly?: boolean
}

/** Customer file a typed CIF number stands for. */
export function useCustomer(text: string) {
  const cifNo = text.trim()
  return useRead('customers/{cifNo}', { cifNo }, { when: /^\d{10}$/.test(cifNo) })
}

/** Finds a customer file by name or CIF number, with the keys of the account field. */
export function CustomerCombobox({ label, value, onChange, readOnly, ...control }: CustomerComboboxProps) {
  const t = useT(accounts)
  const word = useT(common)
  const name = useNames()
  const [all, setAll] = useState(false)
  const list = useRead('customers', { query: all ? '' : value.trim(), size: 50 }, { keepPrevious: true })
  const options = list.data?.items ?? []
  const box = useCombobox<Customer>({ id: control.id, options, onAccept: ({ cifNo }) => onChange(cifNo), onPrompt: () => setAll(true), naming: namingOf(value, all, list.fetching) })
  const loading = list.fetching && !list.data
  return (
    <div className={styles.wrap}>
      <TextInput
        {...control}
        {...(readOnly ? {} : box.inputProps)}
        mono
        className={cx(!readOnly && styles.input)}
        readOnly={readOnly}
        value={value}
        placeholder={readOnly ? undefined : word('account.search')}
        onChange={(event) => {
          setAll(false)
          box.type()
          onChange(event.target.value)
        }}
      />
      {!readOnly && (
        <button
          type="button"
          className={styles.toggle}
          tabIndex={-1}
          aria-label={`${word('key.prompt')}: ${label}`}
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
        <ul {...box.listProps} className={styles.list} aria-label={`${t('customers')}: ${label}`}>
          {options.map((customer, index) => (
            <li key={customer.cifNo} {...box.optionProps(customer, index)} className={styles.option}>
              <span className={styles.name}>{customer.name}</span>
              <span className={styles.right}>{name('branch', customer.branch)}</span>
              <span className={cx('mono', styles.second)}>{customer.cifNo}</span>
              <span className={cx(styles.second, styles.right)}>{customer.status === 'ACTIVE' ? '' : <StatusWord code={customer.status} />}</span>
            </li>
          ))}
          {options.length === 0 && (
            <li className={styles.empty} role="presentation">
              {loading ? word('loading') : t('customers.none')}
            </li>
          )}
        </ul>
      )}
      <span className="visually-hidden" role="status">
        {box.open && !loading ? (options.length ? t('customers.matches', { count: options.length }) : t('customers.none')) : ''}
      </span>
    </div>
  )
}
