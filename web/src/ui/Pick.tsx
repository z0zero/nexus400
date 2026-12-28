import type { ComponentProps } from 'react'
import { cx } from './cx'
import { useRowText } from './rowText'
import styles from './Pick.module.css'

/** A cell that opens something on the same page. It looks like the links of other tables and takes the keyboard for its row. */
export function Pick({ className, children, ...rest }: ComponentProps<'button'>) {
  // On a phone the whole row is the button already.
  if (useRowText()) return <span className={className}>{children}</span>
  return (
    <button type="button" className={cx(styles.pick, className)} {...rest}>
      {children}
    </button>
  )
}
