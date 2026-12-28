import type { IntentPhase } from '@/data/intent'
import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import type { Message } from '@/lib/dock'

/** The message line of a page that prepares a command. Problems found on the page come first. */
export function useIntentMessage({ at, ...phase }: IntentPhase, resting: Message, problems: readonly { text: string }[] = []): Message {
  const word = useT(common)
  const text = useText()
  if (problems.length === 1) return { text: problems[0]!.text, tone: 'fail' }
  if (problems.length > 1) return { text: word('problem.count', { count: problems.length }), tone: 'fail' }
  switch (at) {
    case 'REVIEW':
      return { text: word('send.review') }
    case 'SENDING':
      return { text: word('send.sending'), tone: 'wait' }
    case 'UNKNOWN':
      return { text: word('send.unknown'), tone: 'unknown' }
    case 'OFFLINE':
      return { text: word('send.offline'), tone: 'wait' }
    case 'CONFLICT':
      return { text: word('conflict.title'), tone: 'fail' }
    case 'REJECTED':
    case 'FAILED': {
      const { symbol } = (phase as Extract<IntentPhase, { at: 'REJECTED' }>).error
      return { text: text(errorText(symbol)), tone: 'fail', code: errorEntry(symbol).code }
    }
    default:
      return resting
  }
}
