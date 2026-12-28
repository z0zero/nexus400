import type { ActingUser } from '@/data/client'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import styles from './ActAs.module.css'
import { Button, ButtonRow } from './Button'

/** Under a sentence that says why this user cannot do something: staff who can. Behind a login they are only named, because each signs in alone. */
export function ActAs({ users }: { users: readonly ActingUser[] }) {
  const t = useT(common)
  const name = useNames()
  const { actAs } = useSession()
  if (users.length === 0) return null
  if (!actAs) return <p className={styles.row}>{t('ask', { people: users.map((user) => `${user.name}, ${name('role', user.role)} (${user.userId})`).join('; ') })}</p>
  return (
    <div className={styles.row}>
      <ButtonRow>
        {users.map((user) => (
          <Button key={user.userId} onClick={() => actAs(user.userId)}>
            {t('actAs', { name: user.name, role: name('role', user.role) })}
          </Button>
        ))}
      </ButtonRow>
    </div>
  )
}
