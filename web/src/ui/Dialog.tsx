import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { focusTitle } from '@/lib/arrival'
import { useKeys } from '@/lib/keys'
import { Button } from './Button'
import { cx } from './cx'
import { Icon } from './icons'
import { wholeNumbers } from './wholeNumbers'
import styles from './Dialog.module.css'

interface DialogProps {
  title: string
  onClose: () => void
  /** side opens at the edge for reading details; wide fits a table */
  size?: 'normal' | 'wide' | 'side'
  flush?: boolean
  footer?: ReactNode
  /** An open request must not be closed by accident. */
  locked?: boolean
  children: ReactNode
}

/**
 * Modal dialog. Render it only while it is open. Focus starts on the heading, never on the action that posts,
 * and returns to the element that opened it. When the command removed that element, the page heading takes it.
 */
export function Dialog({ title, onClose, size = 'normal', flush, footer, locked = false, children }: DialogProps) {
  const t = useT(common)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const close = () => {
    if (!locked) onClose()
  }
  useKeys([{ key: 'F12', label: t('key.cancel'), run: close }], { modal: true })

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const element = dialog.current
    element?.showModal()
    heading.current?.focus()
    return () => {
      element?.close()
      if (opener?.isConnected && opener !== document.body) opener.focus()
      else focusTitle({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className={cx(styles.dialog, size === 'wide' && styles.wide, size === 'side' && styles.side)}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className={styles.head}>
        <h2 id={titleId} ref={heading} tabIndex={-1} className={styles.title}>
          {wholeNumbers(title)}
        </h2>
        <Button look="quiet" iconOnly aria-label={t('close')} onClick={close} aria-disabled={locked || undefined}>
          <Icon name="close" />
        </Button>
      </div>
      {/* A guided tour explains its step here, because everything behind a dialog is out of reach. */}
      <div data-tour-slot />
      <div className={cx(styles.body, flush && styles.flush)}>{children}</div>
      {footer && <div className={styles.foot}>{footer}</div>}
    </dialog>
  )
}
