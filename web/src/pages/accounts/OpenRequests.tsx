import type { Approval } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { accounts } from '@/i18n/accounts.id'
import { useT } from '@/i18n/core'
import { ApprovalTable } from '@/pages/approvals/ApprovalTable'
import { Section } from '@/ui/Sheet'
import { Ready } from '@/ui/States'

/** Requests that wait for a decision about one account or customer. Until then nothing has changed. */
export function OpenRequests({ concerning }: { concerning: (request: Approval) => boolean }) {
  const t = useT(accounts)
  const { can } = useSession()
  const seesAll = can('approval:read')
  const visible = seesAll || can('journal:read')
  const query = useRead('approvals', { status: 'PENDING', size: 200 }, { when: visible })
  if (!visible) return null
  const found = query.data?.items.filter(concerning) ?? []
  return (
    <Section title={t('requests')} note={query.data && t('requests.count', { count: found.length })} flush={found.length > 0}>
      <Ready query={query}>
        {() =>
          found.length > 0 ? (
            <ApprovalTable rows={found} />
          ) : (
            <p>{t(seesAll ? 'requests.none' : 'requests.noneOwn')}</p>
          )
        }
      </Ready>
    </Section>
  )
}
