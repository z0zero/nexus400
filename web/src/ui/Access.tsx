import roles from '@contracts/catalog/roles.json'
import { permissionsOf, scopeOf } from '@/data/catalog'
import type { ActingUser } from '@/data/client'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import { Button, ButtonRow } from './Button'
import styles from './Access.module.css'

export interface Access {
  allowed: boolean
  /** ROLE: the role has no permission. BRANCH: it has, but the record belongs to another branch. */
  obstacle?: 'ROLE' | 'BRANCH'
  permission: string
  /** Branch that owns the record. Undefined where the user's own branch is used. */
  branch?: string
  /** Demo users who may do it, one per role. */
  candidates: readonly ActingUser[]
}

/** Whether the current user may use a service, after the permission and the branch rule of SPEC section 5. */
export function useAccess(permission: string, branch?: string): Access {
  const { user, can, users, candidatesFor } = useSession()
  const inReach = (one: ActingUser) => branch === undefined || scopeOf(one.role) === 'BANK' || one.branch === branch
  const obstacle = !can(permission) ? 'ROLE' : user && !inReach(user) ? 'BRANCH' : undefined
  const able = branch === undefined ? candidatesFor(permission) : users.filter((one) => permissionsOf(one.role).includes(permission) && inReach(one))
  const candidates = able.filter((one, index) => able.findIndex(({ role }) => role === one.role) === index)
  return { allowed: obstacle === undefined, obstacle, permission, branch, candidates }
}

/** Why the current user cannot do it, and who can. */
export function AccessNote({ access }: { access: Access }) {
  const t = useT(common)
  const name = useNames()
  const { user, actAs } = useSession()
  const { obstacle, branch, permission, candidates } = access
  if (!obstacle) return null
  const able = roles.roles.filter(({ permissions }) => permissions.includes(permission)).map(({ code }) => name('role', code)).join(', ')
  return (
    <div className={styles.access}>
      <p>{obstacle === 'ROLE' ? t('access.role', { role: name('role', user?.role ?? ''), roles: able }) : t('access.branch', { branch: name('branch', branch ?? ''), own: name('branch', user?.branch ?? '') })}</p>
      {actAs && candidates.length > 0 && (
        <ButtonRow>
          {candidates.map((candidate) => (
            <Button key={candidate.userId} onClick={() => actAs(candidate.userId)}>
              {t('denied.actAs', { name: candidate.name, role: name('role', candidate.role) })}
            </Button>
          ))}
        </ButtonRow>
      )}
    </div>
  )
}
