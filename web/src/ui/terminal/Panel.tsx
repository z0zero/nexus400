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
  /** Present while an operator error holds the keyboard. Ctrl, Escape or the legend unlocks it, and Enter does nothing until then. */
  onReset?: () => void
  onActivate?: () => void
  /** For a record without input fields: Enter works at once, as on the device, although no field has the cursor. */
  confirms?: boolean
  children: ReactNode
}

/** Blanks a field from the cursor on. React has to see it as typing. A selected field was only passed through, so it keeps its text. */
function eraseToEnd(input: HTMLInputElement): void {
  const { selectionStart, selectionEnd, value } = input
  if (selectionStart === null || selectionStart !== selectionEnd || selectionStart === value.length) return
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value.slice(0, selectionStart))
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Numeric keypad plus is Field Exit in the common emulators. It clears the rest of the field and moves on without submitting. */
function fieldExit(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.code !== 'NumpadAdd') return
  event.preventDefault()
  if (event.target instanceof HTMLInputElement && !event.target.readOnly) eraseToEnd(event.target)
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

/** Reset comes before every other meaning of these keys, so that Escape does not also leave the screen. */
function useReset(onReset: (() => void) | undefined): void {
  const reset = useEffectEvent(() => onReset?.())
  const active = onReset !== undefined
  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Control' && event.key !== 'Escape') return
      event.preventDefault()
      reset()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [active])
}

/**
 * A 5250 screen as one real form on an 80 column grid. Positions follow the display file, inputs keep real labels,
 * and the status area is text. Below 720 pixels it starts in a readable single column.
 */
export function Panel({ id, code, title, message, enter, onEnter, inhibited: busy = false, onReset, onActivate, confirms = false, children }: PanelProps) {
  const t = useT(terminal)
  // F1 belongs to the guided tour around the screen, not to the display file.
  const keys = usePageKeys().filter(({ key }) => key !== 'F1')
  const { user } = useSession()
  const inhibited = busy || onReset !== undefined
  useReset(onReset)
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
          data-screen={linear ? undefined : '5250'}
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
          <span className={cx(styles.cell, styles.blu, styles.end)} style={place(1, 64, 17)}>
            {user && `${user.userId}/${user.branch}`}
          </span>
          <LinearPanel value={linear}>{children}</LinearPanel>
          <div className={cx(styles.cell, styles.legend)} style={place(22, 2, 78)}>
            {/* Two buttons for React too: one that turned into the submit button during its own click would send the screen. */}
            {onReset ? (
              <button key="reset" type="button" onMouseDown={(event) => event.preventDefault()} onClick={onReset}>
                Ctrl={t('reset')}
              </button>
            ) : (
              <button key="enter" type="submit">
                {t('enter')}={enter}
              </button>
            )}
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
