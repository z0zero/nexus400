/** A table as text. Amounts stay plain decimals with a point, so a spreadsheet and a script read the same value. */
export type CsvRow = readonly (string | number | null)[]

/** A leading sign makes a spreadsheet run the text as a formula. Numbers keep theirs. */
const harmless = (text: string): string => (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text)

function cell(value: string | number | null): string {
  const text = value === null ? '' : harmless(String(value))
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export const toCsv = (rows: readonly CsvRow[]): string => rows.map((row) => `${row.map(cell).join(',')}\r\n`).join('')

/** The byte order mark tells spreadsheet programs that the file is UTF-8. */
export function download(name: string, csv: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
