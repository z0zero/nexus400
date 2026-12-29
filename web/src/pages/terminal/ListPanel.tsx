import { useEffect, useState, type ReactNode } from 'react'
import type { ClientFailure } from '@/data/client'
import { errorText } from '@/i18n/errors'
import { session } from '@/i18n/session.id'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { usePageMessage, type Message } from '@/lib/dock'
import { NARROW, useMedia } from '@/lib/useMedia'
import { useLinear } from '@/ui/terminal/linear'
import type { TerminalColour } from '@/ui/terminal/Panel'
import { Hotspot, OptionField, Text } from '@/ui/terminal/parts'
import { Roll } from './Roll'
import { SessionPanel } from './SessionPanel'
import { fit } from './screens'
import { SessionLine } from './SessionLine'
import styles from './Session.module.css'
import { useDigits } from './useDigits'

/** Lines of one screen. The rest follows with the roll keys. */
export const LINES = 10
const FIRST_ROW = 8

export interface ListColumn<T> {
  header: string
  col: number
  span: number
  end?: boolean
  colour?: TerminalColour
  /** In the phone layout: on the first line, below it with its heading in front, or left out. Otherwise below it as it is. */
  phone?: 'lead' | 'named' | 'none'
  cell: (row: T) => string
}

interface ListPanelProps<T> {
  code: string
  title: string
  columns: readonly ListColumn<T>[]
  /** Undefined while the list is read. */
  rows: readonly T[] | undefined
  failure?: ClientFailure
  keyOf: (row: T) => string
  nameOf: (row: T) => string
  /** Option 5. Without it the list has no option column and Enter goes back. */
  onDisplay?: (row: T) => Message | undefined
  onBack: () => void
  empty: string
  note?: Message
  page?: number
  pages?: number
  onPage?: (page: number) => void
}

function Lines<T>({ columns, rows, keyOf, nameOf, onUse, option }: Pick<ListPanelProps<T>, 'columns' | 'keyOf' | 'nameOf'> & { rows: readonly T[]; onUse?: (row: T) => void; option: (row: T, at: number) => ReactNode }) {
  if (useLinear()) {
    return (
      <ul className={styles.lines}>
        {rows.map((row, index) => (
          <li key={keyOf(row)}>
            {option(row, index)}
            <button type="button" className={styles.line} disabled={!onUse} onClick={() => onUse?.(row)}>
              <span className={styles.lead}>
                {columns
                  .filter(({ phone }) => phone === 'lead')
                  .map((column) => (
                    <span key={column.col}>{column.cell(row)}</span>
                  ))}
              </span>
              <span className={styles.rest}>
                {columns
                  .filter(({ phone }) => phone !== 'lead' && phone !== 'none')
                  .map((column) => (column.phone === 'named' ? `${column.header} ${column.cell(row)}` : column.cell(row)))
                  .filter(Boolean)
                  .join(', ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    )
  }
  return rows.map((row, index) => (
    <div key={keyOf(row)} role="group" aria-label={nameOf(row)} className={styles.contents}>
      {option(row, index)}
      {columns.map(({ col, span, end, colour, cell }, position) =>
        position === 0 && onUse ? (
          <Hotspot key={col} row={FIRST_ROW + index} col={col} span={span} colour={colour ?? 'trq'} onUse={() => onUse(row)}>
            {fit(cell(row), span)}
          </Hotspot>
        ) : (
          <Text key={col} row={FIRST_ROW + index} col={col} span={span} end={end} colour={colour}>
            {fit(cell(row), span)}
          </Text>
        ),
      )}
    </div>
  ))
}

function Headings<T>({ columns, options }: { columns: readonly ListColumn<T>[]; options: boolean }) {
  const t = useT(session)
  if (useLinear()) return null
  return (
    <>
      {options && (
        <Text row={FIRST_ROW - 1} span={3} colour="wht">
          {t('list.opt')}
        </Text>
      )}
      {columns.map(({ header, col, span, end }) => (
        <Text key={col} row={FIRST_ROW - 1} col={col} span={span} end={end} colour="wht">
          {header}
        </Text>
      ))}
    </>
  )
}

/** A subfile: an option column, headings, up to ten lines, and the word at the end that says whether more follow. */
export function ListPanel<T>({ code, title, columns, rows, failure, keyOf, nameOf, onDisplay, onBack, empty, note, page = 0, pages = 1, onPage }: ListPanelProps<T>) {
  const t = useT(session)
  const word = useT(common)
  const say = useText()
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const [problem, setProblem] = useState<Message & { at?: string }>()
  const digits = useDigits()
  const narrow = useMedia(NARROW)

  const failed: Message | undefined = failure && { text: failure.kind === 'OFFLINE' ? word('offline.title') : say(errorText(failure.symbol ?? 'INTERNAL_ERROR')), tone: 'fail' }
  const resting: Message = rows === undefined ? { text: t('list.loading') } : rows.length === 0 ? { text: empty } : (note ?? { text: t('list.none.typed') })
  const message = digits.error ?? failed ?? problem ?? resting
  usePageMessage(message)

  const idOf = (row: T) => `option-${keyOf(row)}`
  const display = (row: T) => setProblem(onDisplay?.(row))
  const enter = () => {
    if (!onDisplay) return onBack()
    const line = rows?.find((row) => typed[keyOf(row)])
    const option = line && typed[keyOf(line)]
    if (!line) setProblem({ text: t('list.none.typed'), tone: 'fail' })
    else if (option === '5') display(line)
    else {
      setProblem({ text: t('list.wrong', { option: option ?? '' }), tone: 'fail', at: keyOf(line) })
      document.getElementById(idOf(line))?.focus()
    }
  }
  const option = (row: T, at: number) =>
    onDisplay && (
      <OptionField
        id={idOf(row)}
        row={FIRST_ROW + at}
        label={t('list.option.for', { name: nameOf(row) })}
        maxLength={2}
        invalid={problem?.at === keyOf(row)}
        value={typed[keyOf(row)] ?? ''}
        onChange={(event) =>
          digits.take(event.target.value, (text) => {
            setTyped((current) => ({ ...current, [keyOf(row)]: text }))
            setProblem(undefined)
          })
        }
      />
    )
  const filled = rows !== undefined && rows.length > 0
  // The lines arrive after the screen, and turning the list takes the old ones away. Either way the cursor belongs into the first line.
  const first = onDisplay && filled && !narrow ? idOf(rows[0]!) : undefined
  useEffect(() => {
    const field = first === undefined ? null : document.getElementById(first)
    if (field && (document.activeElement?.contains(field) ?? true)) field.focus()
  }, [first])
  return (
    <SessionPanel id={`session-${code}`} code={code} title={title} message={message} enter={t(onDisplay ? 'display' : 'back')} onEnter={enter} onReset={digits.reset} confirms={!onDisplay || !filled}>
      <SessionLine />
      {onDisplay && filled && (
        <>
          <Text row={4} colour="blu">
            {t('list.instruction')}
          </Text>
          <Text row={5} col={4} colour="blu">
            {t('list.options')}
          </Text>
        </>
      )}
      {filled ? (
        <>
          <Headings columns={columns} options={onDisplay !== undefined} />
          <Lines columns={columns} rows={rows} keyOf={keyOf} nameOf={nameOf} onUse={onDisplay && display} option={option} />
          <Roll row={19} page={page} pages={pages} onPage={(next) => onPage?.(next)} />
        </>
      ) : (
        <Text row={FIRST_ROW}>{message.text}</Text>
      )}
    </SessionPanel>
  )
}
