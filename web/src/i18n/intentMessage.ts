import type { IntentPhase } from '@/data/intent'
import type { Message } from '@/lib/dock'
import { common } from './common.id'
import type { TextRef } from './core'
import { errorEntry, errorText } from './errors'

/** The message line for a form with one command. The words of the page say what is typed and sent, the catalogue says the rest. */
export function intentMessage(phase: IntentPhase, text: (ref: TextRef) => string, own: { draft: string; sending: string }): Message {
  switch (phase.at) {
    case 'SENDING':
      return { text: own.sending, tone: 'wait' }
    case 'UNKNOWN':
      return { text: text(common.ref('unknown.title')), tone: 'unknown' }
    case 'OFFLINE':
      return { text: text(common.ref('offline.title')), tone: 'wait' }
    case 'CONFLICT':
      return { text: text(common.ref('conflict.title')), tone: 'fail' }
    case 'REJECTED':
    case 'FAILED':
      return { text: text(errorText(phase.error.symbol)), tone: 'fail', code: errorEntry(phase.error.symbol).code }
    default:
      return { text: own.draft }
  }
}
