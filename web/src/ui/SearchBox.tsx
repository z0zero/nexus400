import { useState } from 'react'
import { TextInput } from './Field'
import { Filter } from './FilterBar'
import styles from './SearchBox.module.css'

interface SearchBoxProps {
  id: string
  label: string
  /** The words in the address. */
  value?: string
  onChange: (value: string | undefined) => void
  /** Runs on Enter. It has to read again, because the list on the screen may still answer the words before. */
  onEnter: () => Promise<void>
}

/** The search above a list. It is the task of its page, so it never folds away with the filters. */
export function SearchBox({ id, label, value = '', onChange, onEnter }: SearchBoxProps) {
  const [box, setBox] = useState({ typed: value, value })
  // The address leaves out blanks at the ends, so typing is not disturbed. Any other difference comes from outside, as when the menu opens the list afresh.
  if (box.value !== value) setBox({ typed: box.typed.trim() === value ? box.typed : value, value })
  return (
    <form
      className={styles.search}
      role="search"
      data-print={value ? undefined : 'hide'}
      onSubmit={(event) => {
        event.preventDefault()
        onEnter().catch(() => undefined) // the list below already says why nothing can be read
      }}
    >
      <Filter id={id} label={label}>
        <TextInput
          id={id}
          type="search"
          value={box.typed}
          onChange={(event) => {
            setBox({ typed: event.target.value, value })
            onChange(event.target.value.trim() || undefined)
          }}
        />
      </Filter>
    </form>
  )
}
