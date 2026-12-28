import type { ComponentProps, ReactNode } from 'react'
import { cx } from '../cx'
import { leaderFor } from './leader'
import { place, type TerminalColour } from './Panel'
import styles from './Terminal.module.css'

/** Column where every input starts. Labels and leaders get the 30 columns before it. */
export const INPUT_COL = 32
const LABEL_COL = 2
const LABEL_SPAN = 30

export function Text({ row, col = LABEL_COL, span, colour = 'grn', end, heading, children }: { row: number; col?: number; span?: number; colour?: TerminalColour; end?: boolean; heading?: boolean; children: ReactNode }) {
  return (
    <span className={cx(styles.cell, styles[colour], end && styles.end, heading && styles.label)} style={place(row, col, span ?? 81 - col)}>
      {children}
    </span>
  )
}

function Leader({ label, indent, span = LABEL_SPAN }: { label: string; indent: number; span?: number }) {
  return (
    <span className={styles.leader} aria-hidden="true">
      {leaderFor(label, LABEL_COL + indent, span - indent)}
    </span>
  )
}

/** A labelled read-only value on one row. */
export function Output({ row, label, indent = 0, colour = 'trq', width = 48, end, children }: { row: number; label: string; indent?: number; colour?: TerminalColour; width?: number; end?: boolean; children: ReactNode }) {
  return (
    <>
      <span className={cx(styles.cell, styles.label)} style={place(row, LABEL_COL + indent, LABEL_SPAN - indent)}>
        {label}
        <Leader label={label} indent={indent} />
      </span>
      <span className={cx(styles.cell, styles[colour], end && styles.end)} style={place(row, INPUT_COL, width)}>
        {children}
      </span>
    </>
  )
}

export interface TerminalInputProps extends Omit<ComponentProps<'input'>, 'width'> {
  id: string
  row: number
  /** Column of the first position. Every label and its leader fill the columns before it. */
  at?: number
  label: string
  /** Field length in columns. */
  width: number
  numeric?: boolean
  invalid?: boolean
  twin?: boolean
  /** Text after the field, such as the customer name. */
  after?: ReactNode
  /** Prompt window opened with F4. */
  popup?: ReactNode
}

export function Field({ id, row, at = INPUT_COL, label, width, numeric, invalid, twin, after, popup, ...rest }: TerminalInputProps) {
  return (
    <>
      <label className={cx(styles.cell, styles.label)} style={place(row, LABEL_COL, at - LABEL_COL)} htmlFor={id}>
        {label}
        <Leader label={label} indent={0} span={at - LABEL_COL} />
      </label>
      <div className={cx(styles.cell, styles.fieldWrap)} style={place(row, at, width)}>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          {...rest}
          id={id}
          className={cx(styles.input, numeric && styles.end, twin && styles.twin)}
          aria-invalid={invalid || undefined}
          data-row={row}
          data-col={at}
          data-width={width}
          data-end={numeric || undefined}
        />
        {popup}
      </div>
      {after !== undefined && (
        <span className={cx(styles.cell, styles.wht)} style={place(row, at + width + 2, 80 - at - width - 1)}>
          {after}
        </span>
      )}
    </>
  )
}

/** The two positions in front of a list line. Its label is for screen readers, because the column heading names it on screen. */
export function OptionField({ id, row, label, invalid, ...rest }: Omit<ComponentProps<'input'>, 'width'> & { id: string; row: number; label: string; invalid?: boolean }) {
  return (
    <span className={cx(styles.cell, styles.option)} style={place(row, LABEL_COL, 2)}>
      <input type="text" inputMode="numeric" autoComplete="off" spellCheck={false} {...rest} id={id} className={styles.input} aria-label={label} aria-invalid={invalid || undefined} data-row={row} data-col={LABEL_COL} data-width={2} />
    </span>
  )
}

/** Text that acts when it is clicked, as emulators offer for menu options and list lines. The keyboard uses the option field. */
export function Hotspot({ row, col, span, colour = 'grn', onUse, children }: { row: number; col: number; span: number; colour?: TerminalColour; onUse: () => void; children: ReactNode }) {
  return (
    <button type="button" tabIndex={-1} className={cx(styles.cell, styles.hotspot, styles[colour])} style={place(row, col, span)} onMouseDown={(event) => event.preventDefault()} onClick={onUse}>
      {children}
    </button>
  )
}
