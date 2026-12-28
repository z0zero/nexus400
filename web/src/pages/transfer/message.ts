import { useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import { transfer } from '@/i18n/transfer.id'
import type { Message } from '@/lib/dock'
import type { TransferControls } from './useTransfer'

/** The message line of a transfer, shared by its page and the 5250 session. */
export function useTransferMessage(desk: TransferControls): Message {
  const t = useT(transfer)
  const word = useT(common)
  const text = useText()
  const { phase } = desk.intent
  if (desk.problems.length === 1) return { text: desk.problems[0]!.text, tone: 'fail' }
  if (desk.problems.length > 1) return { text: word('problem.count', { count: desk.problems.length }), tone: 'fail' }
  switch (phase.at) {
    case 'REVIEW':
      return { text: t('message.review') }
    case 'SENDING':
      return { text: t('message.sending'), tone: 'wait' }
    case 'UNKNOWN':
      return { text: t('message.unknown'), tone: 'unknown' }
    case 'OFFLINE':
      return { text: t('message.offline'), tone: 'wait' }
    case 'CONFLICT':
      return { text: word('conflict.title'), tone: 'fail' }
    case 'REJECTED':
    case 'FAILED':
      return { text: text(errorText(phase.error.symbol)), tone: 'fail', code: errorEntry(phase.error.symbol).code }
    default:
      return { text: t('message.draft') }
  }
}
