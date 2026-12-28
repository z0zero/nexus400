import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { authorityOf, scopeOf } from '@/data/catalog'
import { useSession } from '@/data/session'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { Dialog } from '@/ui/Dialog'
import { UserRow, UsersByBranch } from './UserList'
import styles from './UserList.module.css'

export function UserSwitch({ onClose }: { onClose: () => void }) {
  const t = useT(nav)
  const { user: current, users, actAs } = useSession()
  return (
    <Dialog title={t('user.title')} onClose={onClose}>
      <p className={styles.intro}>{t('user.intro')}</p>
      <UsersByBranch users={users}>
        {(user) => {
          const authority = authorityOf(user.role, 'IDR')
          const isCurrent = user.userId === current?.userId
          return (
            <UserRow
              user={user}
              current={isCurrent}
              detail={isCurrent ? t('user.current') : isZero(authority) ? (scopeOf(user.role) === 'BANK' ? t('user.bank') : '') : t('user.authority', { amount: formatMoneyWithSymbol(authority, 'IDR') })}
              onChoose={() => {
                actAs?.(user.userId)
                onClose()
              }}
            />
          )
        }}
      </UsersByBranch>
    </Dialog>
  )
}
