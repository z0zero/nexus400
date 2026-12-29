import { useEffect, useState } from 'react'
import { useT, useText } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useSession } from '@/data/session'
import { navigate } from '@/lib/router'
import { Dialog } from '@/ui/Dialog'
import { FieldRow, TextInput } from '@/ui/Field'
import { useCombobox } from '@/ui/useCombobox'
import { destinations, type Destination } from './goto'
import styles from './GoTo.module.css'

/** Fast path for people who know the number, code or reference, as on an IBM i command line. */
export function GoTo({ onClose }: { onClose: () => void }) {
  const t = useT(nav)
  const text = useText()
  const { can } = useSession()
  const [value, setValue] = useState('')
  const options = destinations(value, can)
  const go = ({ path }: Destination) => {
    onClose()
    navigate(path)
  }
  const box = useCombobox<Destination>({ id: 'goto-field', options, onAccept: go })
  // The list is part of this dialog, so it stays open and leaving the field changes nothing.
  const { input } = box
  useEffect(() => input.current?.focus(), [input])
  return (
    <Dialog title={t('goto.title')} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const first = options[0]
          if (first) go(first)
        }}
      >
        <FieldRow id="goto-field" label={t('goto.label')} hint={t('goto.help')}>
          <TextInput
            {...box.inputProps}
            id="goto-field"
            hinted
            mono
            aria-expanded
            onBlur={undefined}
            aria-controls={box.listProps.id}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              box.type()
            }}
          />
        </FieldRow>
      </form>
      <ul {...box.listProps} className={styles.list} aria-label={t('goto.title')}>
        {options.map((destination, index) => (
          <li key={destination.path} {...box.optionProps(destination, index)} className={styles.option} data-first={index === 0 || undefined}>
            <span className="mono">{destination.mark}</span>
            <span>{text(destination.label)}</span>
          </li>
        ))}
        {options.length === 0 && (
          <li role="presentation" className="help">
            {t('goto.none', { text: value })}
          </li>
        )}
      </ul>
    </Dialog>
  )
}
