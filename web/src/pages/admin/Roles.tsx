import { authorityOf, permissionsOf, scopeOf } from '@/data/catalog'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { useQueryState } from '@/lib/router'
import { useMedia } from '@/lib/useMedia'
import { cx } from '@/ui/cx'
import { Facts } from '@/ui/Facts'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Section } from '@/ui/Sheet'
import styles from './Admin.module.css'
import { CHANNEL_ONLY, RIGHTS, STAFF_ROLES, type Right } from './rights'

const FOUR_EYES = ['rules.self', 'rules.branch', 'rules.limit', 'rules.again', 'rules.finance'] as const
const EXTRA = ['till:supervise', 'sandbox:control'] as const

/** Ten role columns need this much. Below it the roles are written out in two columns. */
const MATRIX = '(min-width: 1440px)'

const partOf = (role: string, { makers, checkers }: Right) => {
  const [does, approves] = [makers.includes(role), checkers.includes(role)]
  return does && approves ? 'mark.both' : does ? 'mark.does' : approves ? 'mark.approves' : 'mark.neither'
}

/** Square for the maker, ring for the checker, and the same in words for a screen reader. */
function Mark({ role, right }: { role: string; right: Right }) {
  const t = useT(admin)
  return (
    <span className={styles.mark}>
      {right.makers.includes(role) && <span className={styles.does} />}
      {right.checkers.includes(role) && <span className={styles.approves} />}
      <span className="visually-hidden">{t(partOf(role, right))}</span>
    </span>
  )
}

/** Column widths in per cent of the table, by the longest word of each role name, so that no name breaks inside a word. */
function roleWidths(names: readonly string[]): readonly string[] {
  const weights = names.map((name) => Math.max(...name.split(' ').map((word) => word.length)) + 3)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  return weights.map((weight) => `${((weight / total) * 71).toFixed(2)}%`)
}

/** One role in a few lines: where it works, up to which amount, and what it reads. */
function RoleFacts({ role }: { role: string }) {
  const t = useT(admin)
  const name = useNames()
  const permissions = permissionsOf(role)
  const rights = RIGHTS.flatMap((group) => group.rights)
  const idle = !rights.some((right) => partOf(role, right) !== 'mark.neither')
  const reads = permissions.filter((permission) => /:read$|^report:/.test(permission))
  const extra = EXTRA.filter((permission) => permissions.includes(permission))
  return (
    <Section title={name('role', role)}>
      <Facts
        items={[
          { label: t('role.scope'), value: t(scopeOf(role) === 'BANK' ? 'role.scope.BANK' : 'role.scope.BRANCH') },
          ...['IDR', 'USD'].map((currency) => ({ label: t('role.limit', { currency }), value: isZero(authorityOf(role, currency)) ? t('authority.none') : formatMoneyWithSymbol(authorityOf(role, currency), currency) })),
          idle && { label: t('role.does'), value: t('role.nothing'), wide: true },
          { label: t('role.reads'), value: reads.map((permission) => t(`read.${permission}` as 'read.cif:read')).join(', '), wide: true },
          extra.length > 0 && { label: t('role.also'), value: extra.map((permission) => t(`also.${permission}`)).join(', '), wide: true },
        ]}
      />
    </Section>
  )
}

/** Who may do and who may approve, for every operation. The same catalogue decides it in every engine. */
export function Roles() {
  const t = useT(admin)
  const name = useNames()
  const [state, setState] = useQueryState()
  const role = state.role && STAFF_ROLES.includes(state.role) ? state.role : undefined
  const matrix = useMedia(MATRIX) && !role
  const named = (codes: readonly string[]) => codes.map((code) => name('role', code)).join(', ')
  const widths = roleWidths(STAFF_ROLES.map((code) => name('role', code)))
  const operation: Column<Right> = { id: 'operation', header: t('col.operation'), slot: 'primary', cell: (right) => <strong>{name('op', right.operation)}</strong> }
  const approval: Column<Right> = { id: 'approval', header: t('col.approval'), slot: 'status', brief: ({ rule, checkers }) => `${t(`approval.full.${rule}`)}${checkers.length > 0 ? `: ${named(checkers)}` : ''}`, cell: ({ rule }) => t(matrix ? `approval.${rule}` : `approval.full.${rule}`) }
  const columns: readonly Column<Right>[] = matrix
    ? [
        { ...operation, width: '17%' },
        { ...approval, width: '12%' },
        ...STAFF_ROLES.map((code, index) => ({ id: code, header: name('role', code), width: widths[index]!, cell: (right: Right) => <Mark role={code} right={right} /> })),
      ]
    : [
        { ...operation, width: '22%' },
        role ? { id: 'part', header: name('role', role), slot: 'meta', width: '24%', cell: (right) => t(partOf(role, right)) } : { id: 'makers', header: t('col.makers'), slot: 'meta', width: '24%', brief: ({ makers }) => `${t('col.makers')}: ${named(makers)}`, cell: ({ makers }) => named(makers) },
        { ...approval, width: '24%' },
        { id: 'checkers', header: t('col.checkers'), cell: ({ checkers }) => (checkers.length > 0 ? named(checkers) : t('checkers.none')) },
      ]
  const wanted = (right: Right) => !role || partOf(role, right) !== 'mark.neither'
  return (
    <>
      <FilterBar active={role ? 1 : 0} onClear={() => setState({ role: undefined })}>
        <SelectFilter id="admin-role" label={t('role')} all={t('role.all')} value={role} options={STAFF_ROLES.map((code) => ({ value: code, label: name('role', code) }))} onChange={(next) => setState({ role: next })} />
      </FilterBar>
      {role && <RoleFacts role={role} />}
      {matrix && (
        <p className={styles.legend}>
          <span>
            <span className={styles.does} /> {t('mark.does')}
          </span>
          <span>
            <span className={styles.approves} /> {t('mark.approves')}
          </span>
        </p>
      )}
      {RIGHTS.map(({ group, rights }) => ({ group, rows: rights.filter(wanted) }))
        .filter(({ rows }) => rows.length > 0)
        .map(({ group, rows }) => (
          <Section key={group} title={t(`group.${group}`)} note={t('role.count', { count: rows.length })} flush>
            <div className={cx(matrix && styles.matrix)}>
              <LedgerTable caption={t(`group.${group}`)} columns={columns} rows={rows} rowKey={({ operation }) => operation} rowName={({ operation }) => name('op', operation)} />
            </div>
          </Section>
        ))}
      <Section title={t('rules')}>
        <ul className={styles.rules}>
          {FOUR_EYES.map((rule) => (
            <li key={rule}>{t(rule)}</li>
          ))}
        </ul>
        <p className={styles.note}>{t('channelOnly', { list: CHANNEL_ONLY.map((code) => name('op', code)).join(', ') })}</p>
      </Section>
    </>
  )
}
