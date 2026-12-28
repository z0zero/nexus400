import { ledgerPath, yearStart } from '@/data/books'
import { useCollected } from '@/data/collect'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { useNames } from '@/i18n/useNames'
import { formatDateTime } from '@/lib/format'
import { add, formatMoney, isZero, subtract } from '@/lib/money'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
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

/** The two amounts per branch and currency, as the books stand now. */
function Sides({ check }: { check: CheckCode }) {
  const t = useT(reconciliation)
  const name = useNames()
  const { can } = useSession()
  const needs = NEEDS[check]
  const mayRead = needs.left !== '' && can(needs.left)
  const right = can(needs.right)
  const query = useCollected('sides', { check, left: mayRead, right }, readSides, mayRead || right)
  const tooMany = query.data?.tooMany ?? false
  const left = mayRead && !tooMany
  const where = ({ branch, gl }: SideRow) => (branch ? name('branch', branch) : t('check.bank')) + (gl ? `, GL ${gl}` : '')
  const columns: readonly Column<SideRow>[] = [
    { id: 'where', header: t('check.group'), slot: 'primary', cell: where },
    { id: 'currency', header: t('check.currency'), slot: 'meta', cell: ({ currency }) => currency },
    ...(left ? ([{ id: 'left', header: t(`left.${check}`), align: 'end', slot: right ? 'metaEnd' : 'amount', cell: (row) => row.left && formatMoney(row.left, row.currency) }] satisfies Column<SideRow>[]) : []),
    ...(right ? ([{ id: 'right', header: t(`right.${check}`), align: 'end', slot: 'amount', cell: (row) => row.right && formatMoney(row.right, row.currency) }] satisfies Column<SideRow>[]) : []),
    ...(left && right ? ([{ id: 'difference', header: t('col.difference'), align: 'end', cell: (row) => row.difference && <strong>{formatMoney(row.difference, row.currency)}</strong> }] satisfies Column<SideRow>[]) : []),
  ]
  const hidden = [
    tooMany && t('check.hidden.many', { limit: MOST_ACCOUNTS }),
    !mayRead && (needs.left === '' ? t('check.hidden.noRead') : t('check.hidden.left', { side: t(`left.${check}`), permission: needs.left })),
    !right && t('check.hidden.right', { permission: needs.right }),
  ].filter((text) => text !== false)
  return (
    <section aria-labelledby="sides-title">
      <div className={styles.head}>
        <h3 id="sides-title">{t('note.sides')}</h3>
        <p>{t('note.sides.at')}</p>
      </div>
      {(mayRead || right) && (
        <Ready query={query}>
          {({ rows }) => {
            const off = add('0.00', ...rows.map(({ difference = '0.00' }) => (difference.startsWith('-') ? subtract('0.00', difference) : difference)))
            return (
              <>
                {rows.length > 0 && <LedgerTable caption={t('check.title', { check: t(`check.${check}`) })} columns={columns} rows={rows} rowKey={(row) => `${row.branch}-${row.gl}-${row.currency}`} rowName={(row) => `${where(row)}, ${row.currency}`} tabular />}
                {(rows.length === 0 || (left && right)) && (
                  <p className={styles.text}>
                    <StatusWord code={isZero(off) ? 'PASS' : 'FAIL'} word={rows.length === 0 ? t('check.now.empty') : isZero(off) ? t('check.now.ok') : t('check.now.off', { amount: formatMoney(off, 'IDR') })} />
                  </p>
                )}
              </>
            )
          }}
        </Ready>
      )}
      {hidden.map((text) => (
        <p key={text} className={styles.help}>
          {text}
        </p>
      ))}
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
        <p>{t(`explain.${code}`)}</p>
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
