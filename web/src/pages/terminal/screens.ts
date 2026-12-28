import type { Message } from '@/lib/dock'

/** Screens of the session. What a screen shows is part of its place on the stack, so F12 finds it as it was opened. */
export type Screen =
  | { at: 'SIGN_ON'; note?: Message }
  | { at: 'MENU' }
  | { at: 'TRANSFER' }
  | { at: 'INQUIRY'; entry?: string; note?: Message }
  | { at: 'JOURNAL' }
  | { at: 'APPROVALS' }
  | { at: 'APPROVAL'; approvalId: string; note?: Message }
  | { at: 'BATCH' }
  | { at: 'RUN'; runId: string }

export type Stack = readonly [Screen, ...Screen[]]
export const START: Stack = [{ at: 'SIGN_ON' }]

/** What a screen may do with the session. */
export interface SessionControls {
  open: (screen: Screen) => void
  /** Takes the place of the current screen, for example the posting after its transfer. F12 then skips the finished one. */
  replace: (screen: Screen) => void
  back: () => void
}

/** Cuts text to its field, as a display file does. */
export const fit = (text: string, columns: number): string => (text.length > columns ? text.slice(0, columns) : text)

/** Accepted entries of the posting inquiry: an account number with or without dashes, or a journal reference. */
export function readEntry(text: string): { accountNo: string } | { reference: string } | undefined {
  const entry = text.trim().toUpperCase()
  if (/^NX\d{1,12}$/.test(entry)) return { reference: entry }
  const digits = entry.replace(/[\s-]/g, '')
  return /^\d{12}$/.test(digits) ? { accountNo: digits } : undefined
}
