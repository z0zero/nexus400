import type { ComponentProps, ReactNode } from 'react'
import { href } from '@/lib/router'
import { cx } from './cx'
import styles from './Button.module.css'

type Look = 'primary' | 'plain' | 'quiet'
type ButtonProps = ComponentProps<'button'> & { look?: Look; busy?: boolean; iconOnly?: boolean }

const lookClass = (look: Look) => cx(styles.button, look === 'primary' && styles.primary, look === 'quiet' && styles.quiet)

/** A busy button stays visible and focusable. It ignores further presses instead of disappearing. */
export function Button({ look = 'plain', busy = false, iconOnly = false, className, onClick, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      data-look={look === 'primary' ? look : undefined}
      className={cx(lookClass(look), iconOnly && styles.iconOnly, className)}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault()
        else onClick?.(event)
      }}
      {...rest}
    />
  )
}

export function LinkButton({ to, look = 'plain', children }: { to: string; look?: Look; children: ReactNode }) {
  return (
    <a className={lookClass(look)} href={href(to)}>
      {children}
    </a>
  )
}

export function ButtonRow({ children }: { children: ReactNode }) {
  return <div className={styles.row}>{children}</div>
}
