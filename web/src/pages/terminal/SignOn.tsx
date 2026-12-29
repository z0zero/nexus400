import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { session } from '@/i18n/session.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, type Message } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { Output, Text } from '@/ui/terminal/parts'
import { SessionPanel } from './SessionPanel'
import type { SessionControls } from './screens'

export function SignOn({ note, open }: SessionControls & { note?: Message }) {
  const t = useT(session)
  const name = useNames()
  const language = useLanguage()
  const { user, mode, server } = useSession()
  const service = mode !== 'NATIVE' ? 'none' : server?.native.state === 'AVAILABLE' ? 'ready' : 'away'
  const { data: day } = useRead('system/business-day', {})
  const message = note ?? { text: t('signon.message') }
  usePageMessage(message)
  return (
    <SessionPanel id="session-sign-on" code="NXSGN01" title={t('signon.title')} message={message} enter={t('continue')} onEnter={() => open({ at: 'MENU' })} confirms>
      <Output row={5} label={t('signon.system')} colour="wht">
        {mode && t(`signon.system.${mode}`)}
      </Output>
      <Output row={6} label={t('signon.native')}>
        {t(`signon.native.${service}`)}
      </Output>
      <Output row={8} label={t('signon.user')}>
        {user && `${user.userId}  ${user.name}`}
      </Output>
      <Output row={9} label={t('signon.role')}>
        {user && name('role', user.role)}
      </Output>
      <Output row={10} label={t('signon.branch')}>
        {user && `${user.branch}  ${name('branch', user.branch)}`}
      </Output>
      <Output row={12} label={t('signon.date')}>
        {day && formatDate(day.businessDate, language)}
      </Output>
      <Output row={13} label={t('signon.day')}>
        {day && name('day', day.state)}
      </Output>
      <Text row={16} heading>
        {t('signon.note')}
      </Text>
    </SessionPanel>
  )
}
