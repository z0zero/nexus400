import { ledgerPath, yearStart } from '@/data/books'
import { rolesWith } from '@/data/catalog'
import { useCollected } from '@/data/collect'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { useNames } from '@/i18n/useNames'
import { useRoleList } from '@/i18n/useRoleList'
import { formatDateTime } from '@/lib/format'
import { add, formatMoney, isZero, subtract } from '@/lib/money'
import { NARROW, useMedia } from '@/lib/useMedia'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { RuleLink } from '@/ui/RuleLink'
import { Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { MOST_ACCOUNTS, NEEDS, readSides, type Check, type CheckCode, type Run, type SideRow } from './rules'
import { useDetail } from './useDetail'
import styles from './Reconciliation.module.css'

const LEDGERS: Record<CheckCode, readonly string[]> = {
  TRIAL_BALANCE: [],
  INTERBRANCH: ['1900'],
  SUBLEDGER: ['2010', '2020', '2030', '1200'],
  TILL: ['1020'],
  INTEREST_PAYABLE: ['2100'],
  LOAN_INTEREST: ['1210'],
  CLEARING: ['2310'],
  SUSPENSE: ['2300'],
}

/** Groups that differ come first. */
const differs = ({ difference }: SideRow) => difference !== undefined && !isZero(difference)

/** The two amounts per branch and currency, as the books stand now. */
function Sides({ check }: { check: CheckCode }) {
  const t = useT(reconciliation)
  const name = useNames()
  const list = useRoleList()
  const { can } = useSession()
  const needs = NEEDS[check]
  const mayRead = needs.left !== '' && can(needs.left)
  const right = can(needs.right)
  const query = useCollected('sides', { check, left: mayRead, right }, readSides, mayRead || right)
  const tooMany = query.data?.tooMany ?? false
  const left = mayRead && !tooMany
  const where = ({ branch, gl }: SideRow) => (branch ? name('branch', branch) : t('check.bank')) + (gl ? `, GL ${gl}` : '')
  const both = left && right
  const narrow = useMedia(NARROW)
  const amount = (row: SideRow, side: 'left' | 'right') => formatMoney(row[side] ?? '0.00', row.currency)
  const difference: Column<SideRow> = { id: 'difference', header: t('col.difference'), align: 'end', slot: 'amount', cell: (row) => row.difference && <strong>{formatMoney(row.difference, row.currency)}</strong> }
  // Two amounts and their difference do not fit on a phone next to each other, so there they stand below one another.
  const columns: readonly Column<SideRow>[] =
    narrow && both
      ? [
          { id: 'where', header: t('check.group'), slot: 'primary', cell: (row) => `${where(row)}, ${row.currency}` },
          { id: 'left', header: t(`left.${check}`), slot: 'meta', cell: (row) => `${t(`left.${check}`)} ${amount(row, 'left')}` },
          { ...difference, cell: (row) => row.difference && `${t('col.difference')} ${formatMoney(row.difference, row.currency)}` },
          { id: 'right', header: t(`right.${check}`), slot: 'status', cell: (row) => <span className={styles.other}>{`${t(`right.${check}`)} ${amount(row, 'right')}`}</span> },
        ]
      : [
          { id: 'where', header: t('check.group'), cell: where },
          { id: 'currency', header: t('check.currency'), cell: ({ currency }) => currency },
          ...(['left', 'right'] as const).filter((side) => (side === 'left' ? left : right)).map((side): Column<SideRow> => ({ id: side, header: t(`${side}.${check}`), align: 'end', cell: (row) => amount(row, side) })),
          ...(both ? [difference] : []),
        ]
  const hidden = [
    tooMany && t('check.hidden.many', { limit: MOST_ACCOUNTS }),
    !mayRead && (needs.left === '' ? t('check.hidden.noRead') : t('check.hidden.left', { side: t(`left.${check}`), roles: list(rolesWith(needs.left)) })),
    !right && t('check.hidden.right', { roles: list(rolesWith(needs.right)) }),
  ].filter((text) => text !== false)
  return (
    <section aria-labelledby="sides-title">
      <div className={styles.head}>
        <h3 id="sides-title">{t('note.sides')}</h3>
        <p>{t('note.sides.at')}</p>
      </div>
      {hidden.map((text) => (
        <p key={text} className={styles.help}>
          {text}
        </p>
      ))}
      {(mayRead || right) && (
        <Ready query={query}>
          {({ rows }) => {
            const off = add('0.00', ...rows.map(({ difference = '0.00' }) => (difference.startsWith('-') ? subtract('0.00', difference) : difference)))
            return (
              <>
                {rows.length > 0 && <LedgerTable caption={t('check.title', { check: t(`check.${check}`) })} columns={columns} rows={rows.toSorted((one, other) => Number(differs(other)) - Number(differs(one)))} rowKey={(row) => `${row.branch}-${row.gl}-${row.currency}`} rowName={(row) => `${where(row)}, ${row.currency}`} tabular={!(narrow && both)} />}
                {(rows.length === 0 || both) && (
                  <p className={styles.text}>
                    <StatusWord code={isZero(off) ? 'PASS' : 'FAIL'} word={rows.length === 0 ? t('check.now.empty') : isZero(off) ? t('check.now.ok') : t('check.now.off', { amount: formatMoney(off, 'IDR') })} />
                  </p>
                )}
              </>
            )
          }}
        </Ready>
      )}
    </section>
  )
}

export function CheckDialog({ run, check, onClose }: { run: Run; check: Check; onClose: () => void }) {
  const t = useT(reconciliation)
  const language = useLanguage()
  const detailOf = useDetail()
  const { can } = useSession()
  const code = check.check
  const period = { from: yearStart(run.businessDate) }
  return (
    <Dialog title={t(`check.${code}`)} size="wide" onClose={onClose} flush>
      <div className={styles.facts}>
        <Facts
          items={[
            { label: t('col.result'), value: <StatusWord code={check.result} /> },
            { label: t('col.difference'), value: <strong>{formatMoney(check.difference, 'IDR')}</strong> },
            { label: t('run.id'), value: `${run.reconId}, ${formatDateTime(run.runAt, language)}` },
            check.detail !== null && { label: t('exc.detail'), value: detailOf(check.detail), wide: true },
          ]}
        />
        <h3>{t('check.what')}</h3>
        <p>
          {t(`explain.${code}`)} <RuleLink check={code} />
        </p>
        {check.result === 'FAIL' && (
          <>
            <h3>{t('check.fix')}</h3>
            <p>
              {t(`fix.${code}`)} {t('check.mixed')}
            </p>
          </>
        )}
      </div>
      <Sides check={code} />
      {can('gl:read') && (
        <div className={styles.links}>
          <ButtonRow>
            {code === 'TRIAL_BALANCE' && <LinkButton to="/ledger">{t('link.trial')}</LinkButton>}
            {LEDGERS[code].map((gl) => (
              <LinkButton key={gl} to={ledgerPath(gl, period)}>
                {t('link.ledger', { gl })}
              </LinkButton>
            ))}
          </ButtonRow>
        </div>
      )}
    </Dialog>
  )
}
