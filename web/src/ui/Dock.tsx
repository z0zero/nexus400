import { useState, type ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { useDockMessage, usePrimary } from '@/lib/dock'
import { usePageKeys, type KeyAction } from '@/lib/keys'
import { Button } from './Button'
import { cx } from './cx'
import { Dialog } from './Dialog'
import { wholeNumbers } from './wholeNumbers'
import styles from './Dock.module.css'

/** Announced without moving focus, like the message line of a 5250 screen. */
export function MessageLine() {
  const message = useDockMessage()
  const tone = message?.tone ?? 'info'
  return (
    <div className={cx(styles.message, tone !== 'info' && styles[tone])} role="status" data-tone={tone}>
      {tone !== 'info' && <span className={styles.mark} aria-hidden="true" />}
      {message?.code && <span className={styles.code}>{message.code}</span>}
      <span>{message && wholeNumbers(message.text)}</span>
    </div>
  )
}

function KeyButton({ action, onDone }: { action: KeyAction; onDone?: () => void }) {
  return (
    <button
      type="button"
      className={styles.key}
      aria-keyshortcuts={action.key}
      // Focus must stay in the field, because F4 and F9 act on it.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        onDone?.()
        action.run()
      }}
    >
      <kbd>{action.key}</kbd>
      {action.label}
    </button>
  )
}

/** Every function key is also a button, because a browser may keep some keys for itself. */
export function KeyBar() {
  const t = useT(common)
  const keys = usePageKeys()
  const primary = usePrimary()
  const [open, setOpen] = useState(false)
  return (
    <div className={styles.bar} role="group" aria-label={t('key.all')}>
      <div className={styles.keys}>
        {keys.map((action) => (
          <KeyButton key={action.key} action={action} />
        ))}
      </div>
      <Button className={styles.more} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {t('key.more')}
      </Button>
      {primary && (
        <Button look="primary" className={styles.primary} busy={primary.busy} {...(primary.form ? { type: 'submit' as const, form: primary.form } : { onClick: primary.run })}>
          {primary.form && <kbd>{t('key.enter')}</kbd>}
          {primary.label}
        </Button>
      )}
      {open && (
        <Dialog title={t('key.all')} onClose={() => setOpen(false)}>
          <div className={styles.sheetKeys}>
            {keys.map((action) => (
              <KeyButton key={action.key} action={action} onDone={() => setOpen(false)} />
            ))}
          </div>
        </Dialog>
      )}
    </div>
  )
}

/** What stands above the message line, such as the step of a tour, moves with the height of the dock. */
export function Dock({ children }: { children?: ReactNode }) {
  return (
    <footer className={styles.dock} data-print="hide">
      {children}
      <MessageLine />
      <KeyBar />
    </footer>
  )
}
