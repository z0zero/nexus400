import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useNames } from '@/i18n/useNames'
import { authorityOf, scopeOf } from '@/data/catalog'
import type { ActingUser } from '@/data/client'
import { useSession } from '@/data/session'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { cx } from '@/ui/cx'
import { Dialog } from '@/ui/Dialog'
import styles from './UserSwitch.module.css'

function byBranch(users: readonly ActingUser[]): readonly [string, readonly ActingUser[]][] {
  return [...new Set(users.map(({ branch }) => branch))].map((branch) => [branch, users.filter((user) => user.branch === branch)])
}

export function UserSwitch({ onClose }: { onClose: () => void }) {
  const t = useT(nav)
  const name = useNames()
  const { user: current, users, actAs } = useSession()
  return (
    <Dialog title={t('user.title')} onClose={onClose}>
      <p className={styles.intro}>{t('user.intro')}</p>
      {byBranch(users).map(([branch, members]) => (
        <section key={branch} className={styles.branch}>
          <h3>
            {name('branch', branch)} {branch}
          </h3>
          <ul>
            {members.map((user) => {
              const authority = authorityOf(user.role, 'IDR')
              const isCurrent = user.userId === current?.userId
              return (
                <li key={user.userId}>
                  <button
                    type="button"
                    className={cx(styles.user, isCurrent && styles.current)}
                    aria-current={isCurrent || undefined}
                    onClick={() => {
                      actAs?.(user.userId)
                      onClose()
                    }}
                  >
                    <span className={styles.name}>{user.name}</span>
                    <span className={cx('mono', styles.id)}>{user.userId}</span>
                    <span>{name('role', user.role)}</span>
                    <span className={styles.detail}>{isCurrent ? t('user.current') : isZero(authority) ? (scopeOf(user.role) === 'BANK' ? t('user.bank') : '') : t('user.authority', { amount: formatMoneyWithSymbol(authority, 'IDR') })}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </Dialog>
  )
}
