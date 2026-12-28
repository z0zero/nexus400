import type { ReactNode } from 'react'
import type { ActingUser } from '@/data/client'
import { useNames } from '@/i18n/useNames'
import { cx } from '@/ui/cx'
import styles from './UserList.module.css'

/** Staff in the order of their branches, for the demo switch and for the sign-in page. */
export function UsersByBranch({ users, beside, children }: { users: readonly ActingUser[]; /** Two branches next to each other where the room allows it. */ beside?: boolean; children: (user: ActingUser) => ReactNode }) {
  const name = useNames()
  const branches = [...new Set(users.map(({ branch }) => branch))]
  return (
    <div className={cx(styles.branches, beside && styles.beside)}>
      {branches.map((branch) => (
        <section key={branch} className={styles.branch}>
          <h3>
            {name('branch', branch)} {branch}
          </h3>
          <ul>
            {users
              .filter((user) => user.branch === branch)
              .map((user) => (
                <li key={user.userId}>{children(user)}</li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function UserRow({ user, current, detail, onChoose }: { user: ActingUser; current: boolean; detail?: string; onChoose: () => void }) {
  const name = useNames()
  return (
    <button type="button" className={cx(styles.user, current && styles.current)} aria-current={current || undefined} onClick={onChoose}>
      <span className={styles.name}>{user.name}</span>
      <span className={cx('mono', styles.id)}>{user.userId}</span>
      <span>{name('role', user.role)}</span>
      {detail !== undefined && <span className={styles.detail}>{detail}</span>}
    </button>
  )
}
