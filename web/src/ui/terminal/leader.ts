/** Dotted leader after a label. Dots fall in every second column, so they line up from row to row. */
export function leaderFor(label: string, col: number, span: number): string {
  let text = ' '
  for (let at = col + label.length + 1; at < col + span - 1; at += 1) text += at % 2 === 0 ? '.' : ' '
  return text
}

export interface CursorPosition {
  row: number
  column: number
}

/** 5250 cursor address of the caret in an input that starts at the given column. */
export function cursorIn(input: HTMLInputElement): CursorPosition | undefined {
  const { row, col, width, end } = input.dataset
  if (!row || !col || !width) return undefined
  const caret = Math.min(input.selectionStart ?? 0, Number(width) - 1)
  const offset = end === undefined ? caret : Math.max(0, Number(width) - input.value.length + (input.selectionStart ?? 0))
  return { row: Number(row), column: Math.min(80, Number(col) + Math.min(offset, Number(width) - 1)) }
}
