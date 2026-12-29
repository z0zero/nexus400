import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { payments as words } from '@/i18n/payments.id'
import { digitsOnly } from '@/lib/format'
import styles from '@/ui/AccountCombobox.module.css'
import { cx } from '@/ui/cx'
import { TextInput, type ControlProps } from '@/ui/Field'
import { Icon } from '@/ui/icons'
import { namingOf } from '@/ui/useAccountOptions'
import { useCombobox } from '@/ui/useCombobox'
import type { VirtualAccount } from './rules'

export function useVirtualAccount(text: string): VirtualAccount | undefined {
  const { data } = useRead('payments/virtual-accounts', { size: 200 }, { when: text.trim() !== '' })
  return data?.items.find(({ vaNo }) => vaNo === digitsOnly(text))
}

interface VirtualAccountInputProps extends ControlProps {
  label: string
  value: string
  onChange: (text: string) => void
  readOnly?: boolean
}

/** The number a customer brings along, with the active ones to choose from. */
export function VirtualAccountInput({ label, value, onChange, readOnly, ...control }: VirtualAccountInputProps) {
  const t = useT(words)
  const word = useT(common)
  const { data, fetching } = useRead('payments/virtual-accounts', { status: 'ACTIVE', size: 200 })
  const wanted = digitsOnly(value)
  const options = (data?.items ?? []).filter(({ vaNo, name, customerName }) => (wanted && vaNo.includes(wanted)) || `${name} ${customerName}`.toLowerCase().includes(value.trim().toLowerCase()))
  const box = useCombobox<VirtualAccount>({ id: control.id, options, onAccept: ({ vaNo }) => onChange(vaNo), naming: namingOf(value, false, fetching) })
  const { ref, ...inputProps } = box.inputProps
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
        onChange={(event) => {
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
        <ul {...box.listProps} className={styles.list} aria-label={`${t('virtual.options')}: ${label}`}>
          {options.map((option, index) => (
            <li key={option.vaNo} {...box.optionProps(option, index)} className={styles.option}>
              <span className={styles.name}>{option.name}</span>
              <span className={styles.right}>{option.customerName}</span>
              <span className={cx('mono', styles.second)}>{option.vaNo}</span>
            </li>
          ))}
          {options.length === 0 && (
            <li className={styles.empty} role="presentation">
              {t('virtual.none')}
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
