import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { common } from '@/i18n/common.id'
import { errorText } from '@/i18n/errors'
import { session } from '@/i18n/session.id'
import { useLanguage, useT, useText } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, type Message } from '@/lib/dock'
import { formatDateTime } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { formatMoney } from '@/lib/money'
import { navigate } from '@/lib/router'
import { Output, Text } from '@/ui/terminal/parts'
import { SessionPanel } from './SessionPanel'
import type { SessionControls } from './screens'
import { SessionLine } from './SessionLine'

/** One approval request. The decision itself belongs to the approvals page, with its preview and its reasons. */
export function Request({ approvalId, note, back }: SessionControls & { approvalId: string; note?: Message }) {
  const t = useT(session)
  const word = useT(common)
  const say = useText()
  const name = useNames()
  const language = useLanguage()
  const { users } = useSession()
  const { data, failure } = useRead('approvals/{approvalId}', { approvalId })
  const pending = data?.status === 'PENDING'
  const message: Message = failure ? { text: say(errorText(failure.symbol ?? 'INTERNAL_ERROR')), tone: 'fail' } : (note ?? { text: data ? t(`approval.message.${data.status}`) : t('list.loading') })
  usePageMessage(message)
  useKeys(pending ? [{ key: 'F9', label: t('decide'), run: () => navigate(`/approvals/${approvalId}`) }] : [])
  return (
    <SessionPanel id="session-request" code="NXAPR02" title={`${t('approval.title')} ${approvalId}`} message={message} enter={t('back')} onEnter={back} confirms>
      <SessionLine />
      {data && (
        <>
          <Output row={5} label={t('journal.status')} colour={pending ? 'ylw' : 'wht'}>
            {word(`status.${data.status}`)}
          </Output>
          <Output row={6} label={t('approvals.operation')}>
            {name('op', data.operation)}
          </Output>
          <Output row={7} label={t('approvals.maker')}>{`${data.maker}  ${users.find(({ userId }) => userId === data.maker)?.name ?? ''}`}</Output>
          <Output row={8} label={t('approval.branch')}>{`${data.originBranch}  ${name('branch', data.originBranch)}`}</Output>
          <Output row={9} label={t('approval.requested')}>
            {formatDateTime(data.requestedAt, language)}
          </Output>
          {data.amount !== null && data.currency !== null && (
            <Output row={11} label={t('journal.amount')} colour="wht">
              {`${formatMoney(data.amount, data.currency)} ${data.currency}`}
            </Output>
          )}
          {data.reference !== null && (
            <Output row={12} label={t('approval.posted')} colour="wht">
              {data.reference}
            </Output>
          )}
          {pending && (
            <Text row={14} heading>
              {t('approval.pending')}
            </Text>
          )}
        </>
      )}
    </SessionPanel>
  )
}
