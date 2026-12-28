import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { StatusWord } from '@/ui/StatusWord'
import type { Verdict } from './evidence'

const LOOK = { MATCH: 'PASS', PASSED: 'PASS', DIFFERS: 'FAIL', FAILED: 'FAIL', PENDING: 'EVIDENCE_PENDING', ERROR: 'UNKNOWN', none: 'INACTIVE', notRun: 'INACTIVE' } as const
export type Result = keyof typeof LOOK

/** The result of one scenario or one file: symbol and word. */
export function Outcome({ result }: { result: Result }) {
  return <StatusWord code={LOOK[result]} word={useT(parity)(`result.${result}`)} />
}

export interface Tally {
  match: number
  differs: number
  pending: number
}

export const tallyOf = (verdicts: readonly (Verdict | undefined)[]): Tally => ({
  match: verdicts.filter((verdict) => verdict === 'MATCH').length,
  differs: verdicts.filter((verdict) => verdict === 'DIFFERS').length,
  pending: verdicts.filter((verdict) => verdict === 'PENDING').length,
})

/** How many scenarios match. In a table of areas the header says what is counted, so the short form is enough. */
export function TallyWord({ tally, of, short = false }: { tally: Tally; of: number; short?: boolean }) {
  const t = useT(parity)
  const { match, differs, pending } = tally
  if (match + differs + pending === 0) return <Outcome result="none" />
  if (differs > 0) return <StatusWord code="FAIL" word={t(short ? 'tally.short.differs' : 'tally.differs', { differs, count: of })} />
  if (match === 0) return <StatusWord code="EVIDENCE_PENDING" word={t(short ? 'result.PENDING' : 'tally.pending')} />
  return <StatusWord code={match === of ? 'PASS' : 'EVIDENCE_PENDING'} word={t(short ? 'tally.short' : 'tally.match', { match, count: of })} />
}

/** All engines in one line, for the narrow rows of a phone. */
export function TallyBrief({ match, differs, pending }: Tally) {
  const t = useT(parity)
  return <StatusWord code={differs > 0 ? 'FAIL' : match > 0 ? 'PASS' : 'EVIDENCE_PENDING'} word={t(differs > 0 ? 'tally.brief.differs' : pending > 0 ? 'tally.brief.pending' : 'tally.brief', { match, differs, pending })} />
}
