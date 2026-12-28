import { rolesWith } from '@/data/catalog'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { reports } from '@/i18n/reports.id'
import { useRoleList } from '@/i18n/useRoleList'
import { usePageMessage } from '@/lib/dock'
import { href } from '@/lib/router'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { REPORTS } from './catalog'
import styles from './Reports.module.css'

const GROUPS = ['finance', 'branch', 'items'] as const

export default function ReportsPage() {
  const t = useT(reports)
  const list = useRoleList()
  const { can } = useSession()
  const open = REPORTS.filter(({ permission }) => can(permission)).length

  usePageMessage({ text: t('message', { open, total: REPORTS.length }) })

  return (
    <Page title={t('title')} code="NXRPT01" sub={t('sub')}>
      <Sheet>
        {GROUPS.map((group) => (
          <Section key={group} title={t(`group.${group}`)} flush>
            <ul className={styles.index}>
              {REPORTS.filter((report) => report.group === group).map(({ id, code, path, permission }) => (
                <li key={id}>
                  {can(permission) ? <a href={href(path)}>{t(id)}</a> : <strong>{t(id)}</strong>}
                  <span className={styles.code}>{code}</span>
                  <p>{t(`${id}.body`)}</p>
                  {!can(permission) && <p className={styles.closed}>{t('closed', { roles: list(rolesWith(permission)) })}</p>}
                </li>
              ))}
            </ul>
          </Section>
        ))}
      </Sheet>
    </Page>
  )
}
