import { desks } from '@/data/desk'
import { emptyLine, type EntryDraft } from './rules'

const PARTS = ['branch', 'gl', 'currency', 'debit', 'credit']
const isLine = (value: unknown): boolean => typeof value === 'object' && value !== null && PARTS.every((part) => typeof (value as Record<string, unknown>)[part] === 'string')

const isDraft = (value: unknown): value is EntryDraft => {
  const { narrative, lines } = (value ?? {}) as Partial<EntryDraft>
  return typeof narrative === 'string' && Array.isArray(lines) && lines.length > 0 && lines.every(isLine)
}

export const entryDesk = desks<EntryDraft>('gl.entry', { narrative: '', lines: [emptyLine('000'), emptyLine('000')] }, isDraft)
