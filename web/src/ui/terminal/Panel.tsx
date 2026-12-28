import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react'
import { useT } from '@/i18n/core'
import { terminal } from '@/i18n/terminal.id'
import { useSession } from '@/data/session'
import type { Message } from '@/lib/dock'
import { usePageKeys } from '@/lib/keys'
import { NARROW, useMedia } from '@/lib/useMedia'
import { cx } from '../cx'
import { cursorIn, type CursorPosition } from './leader'
import { LinearPanel } from './linear'
import styles from './Terminal.module.css'

export type TerminalColour = 'grn' | 'wht' | 'trq' | 'ylw' | 'red' | 'blu'

export const place = (row: number, col: number, span: number): CSSProperties => ({ '--row': row, '--col': col, '--span': span }) as CSSProperties

interface PanelProps {
  id: string
  /** Name of the display file record, for example NXTRF01. */
  code: string
  title: string
  message?: Message
  /** Word for the Enter key, for example 'Review transfer'. */
  enter: string
  onEnter: () => void
  /** True while a request runs: the keyboard is locked, as on the device. */
  inhibited?: boolean
  onActivate?: () => void
  /** For a record without input fields: Enter works at once, as on the device, although no field has the cursor. */
  confirms?: boolean
  children: ReactNode
}

/** Numeric keypad plus is Field Exit in the common emulators. It moves on without submitting. */
function fieldExit(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.code !== 'NumpadAdd') return
  event.preventDefault()
  const inputs = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input:not([readonly])')]
  inputs[(inputs.indexOf(event.target as HTMLInputElement) + 1) % inputs.length]?.focus()
}

const HOME: CursorPosition = { row: 1, column: 1 }
const CONTROLS = 'a, button, input, select, textarea, summary, dialog'

/** Takes the focus the removed input fields left behind and answers Enter. A held-down key never confirms. */
function useConfirmation(active: boolean, onEnter: () => void) {
  const panel = useRef<HTMLElement>(null)
  const enter = useEffectEvent(onEnter)
  useEffect(() => {
    if (!active) return
    if (document.activeElement === document.body) panel.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return
      if (event.target instanceof Element && event.target.closest(CONTROLS)) return
      event.preventDefault()
      enter()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active])
  return panel
}

/**
 * A 5250 screen as one real form on an 80 column grid. Positions follow the display file, inputs keep real labels,
 * and the status area is text. Below 720 pixels it starts in a readable single column.
 */
export function Panel({ id, code, title, message, enter, onEnter, inhibited = false, onActivate, confirms = false, children }: PanelProps) {
  const t = useT(terminal)
  const keys = usePageKeys()
  const { user } = useSession()
  const panel = useConfirmation(confirms && !inhibited, onEnter)
  const narrow = useMedia(NARROW)
  const [wantsGrid, setWantsGrid] = useState(false)
  const [cursor, setCursor] = useState<CursorPosition>({ row: 1, column: 1 })
  const linear = narrow && !wantsGrid
  const { row, column } = confirms ? HOME : cursor
  const follow = (event: SyntheticEvent) => {
    const position = event.target instanceof HTMLInputElement ? cursorIn(event.target) : undefined
    if (position && (position.row !== cursor.row || position.column !== cursor.column)) setCursor(position)
  }
  const keyboard = inhibited ? t('inhibited') : t('keyboard')
  const titleCol = Math.max(12, Math.floor((80 - title.length) / 2) + 1)
  return (
    <section ref={panel} tabIndex={confirms ? -1 : undefined} className={cx(styles.terminal, linear && styles.linear)} aria-label={t('label', { code })} onFocusCapture={onActivate}>
      {narrow && (
        <div className={styles.tools}>
          <button type="button" onClick={() => setWantsGrid(linear)}>
            {linear ? t('grid') : t('linear')}
          </button>
        </div>
      )}
      <div className={styles.frame} {...(narrow && !linear ? { tabIndex: 0, role: 'region', 'aria-label': t('grid') } : {})}>
        <form
          id={id}
          className={styles.screen}
          noValidate
          onKeyDown={fieldExit}
          onKeyUp={follow}
          onSelect={follow}
          onFocus={follow}
          onSubmit={(event) => {
            event.preventDefault()
            if (!inhibited) onEnter()
          }}
        >
          <span className={cx(styles.cell, styles.blu)} style={place(1, 1, 10)}>
            {code}
          </span>
          <span className={cx(styles.cell, styles.wht)} style={place(1, titleCol, title.length)}>
            {title}
          </span>
          <span className={cx(styles.cell, styles.blu, styles.end)} style={place(1, 69, 12)}>
            {user && `${user.userId}/${user.branch}`}
          </span>
          <LinearPanel value={linear}>{children}</LinearPanel>
          <div className={cx(styles.cell, styles.legend)} style={place(22, 2, 78)}>
            <button type="submit">
              {t('enter')}={enter}
            </button>
            {keys.map(({ key, label, run }) => (
              <button key={key} type="button" onMouseDown={(event) => event.preventDefault()} onClick={run} tabIndex={-1}>
                {key}={label}
              </button>
            ))}
          </div>
          {/* Not a live region: the docked message line already announces the same text. */}
          <p className={cx(styles.cell, styles.message, message?.tone === 'fail' ? styles.red : message?.tone === 'unknown' || message?.tone === 'wait' ? styles.ylw : styles.wht)} style={place(24, 2, 78)}>
            {message?.code && `${message.code}  `}
            {message?.text}
          </p>
        </form>
        <div className={styles.oia} aria-hidden="true">
          <span>{inhibited ? 'II' : 'SA'}</span>
          <span>S1</span>
          <span>{keyboard}</span>
          <span>
            {String(row).padStart(2, '0')}/{String(column).padStart(3, '0')}
          </span>
        </div>
        <p className="visually-hidden">{t('status', { keyboard, row, column })}</p>
      </div>
    </section>
  )
}
