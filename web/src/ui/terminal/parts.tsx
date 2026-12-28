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

function Leader({ label, indent }: { label: string; indent: number }) {
  return (
    <span className={styles.leader} aria-hidden="true">
      {leaderFor(label, LABEL_COL + indent, LABEL_SPAN - indent)}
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

export function Field({ id, row, label, width, numeric, invalid, twin, after, popup, ...rest }: TerminalInputProps) {
  return (
    <>
      <label className={cx(styles.cell, styles.label)} style={place(row, LABEL_COL, LABEL_SPAN)} htmlFor={id}>
        {label}
        <Leader label={label} indent={0} />
      </label>
      <div className={cx(styles.cell, styles.fieldWrap)} style={place(row, INPUT_COL, width)}>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          {...rest}
          id={id}
          className={cx(styles.input, numeric && styles.end, twin && styles.twin)}
          aria-invalid={invalid || undefined}
          data-row={row}
          data-col={INPUT_COL}
          data-width={width}
          data-end={numeric || undefined}
        />
        {popup}
      </div>
      {after !== undefined && (
        <span className={cx(styles.cell, styles.wht)} style={place(row, INPUT_COL + width + 2, 80 - INPUT_COL - width - 1)}>
          {after}
        </span>
      )}
    </>
  )
}
