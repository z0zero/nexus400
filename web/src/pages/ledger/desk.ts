import { workDesks } from '@/ui/posting/useWork'
import { emptyLine, type EntryDraft } from './rules'

export const entryDesk = workDesks<EntryDraft>('gl.entry', { narrative: '', lines: [emptyLine('000'), emptyLine('000')] })
