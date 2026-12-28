import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import styles from './ActAs.module.css'
import { Button, ButtonRow } from './Button'

/** Under a sentence that says why this user cannot do something: demo users who can. Without a demo login there is nobody to offer. */
export function ActAs({ permission }: { permission: string }) {
  const t = useT(common)
  const name = useNames()
  const { user, candidatesFor, actAs } = useSession()
  const candidates = candidatesFor(permission, user?.userId)
  if (!actAs || candidates.length === 0) return null
  return (
    <div className={styles.row}>
      <ButtonRow>
        {candidates.map((candidate) => (
          <Button key={candidate.userId} onClick={() => actAs(candidate.userId)}>
            {t('denied.actAs', { name: candidate.name, role: name('role', candidate.role) })}
          </Button>
        ))}
      </ButtonRow>
    </div>
  )
}
