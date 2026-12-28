import { useRead } from '@/data/query'
import { session } from '@/i18n/session.id'
import { useLanguage, useT } from '@/i18n/core'
import { formatDate } from '@/lib/format'
import { useLinear } from '@/ui/terminal/linear'
import { Text } from '@/ui/terminal/parts'

/** Second line of every screen: what this is, and the business date. On a phone the status line above already says both. */
export function SessionLine() {
  const t = useT(session)
  const language = useLanguage()
  const { data } = useRead('system/business-day', {})
  if (useLinear()) return null
  return (
    <>
      <Text row={2} span={40}>
        {t('simulation')}
      </Text>
      <Text row={2} col={62} span={19} end>
        {data && formatDate(data.businessDate, language)}
      </Text>
    </>
  )
}
