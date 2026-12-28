import catalogue from '@contracts/catalog/branches.json'
import { scopeOf } from '@/data/catalog'
import type { Approval } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { formatMoney, isZero } from '@/lib/money'
import { navigate, useQueryState } from '@/lib/router'
import { LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Select } from '@/ui/Field'
import { Filter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Position } from '@/ui/Position'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { balanceTills, CASH_REQUESTS, type Till } from './rules'
import { SessionTable } from './SessionTable'
import styles from './Till.module.css'

/** Head office has no counter, so it has no tills. */
const BRANCHES = catalogue.branches.filter(({ kind }) => kind === 'BRANCH').map(({ code }) => code)

function Requests({ branch }: { branch: string }) {
  const say = useT(words)
  const name = useNames()
  const language = useLanguage()
  const { users, can } = useSession()
  const query = useRead('approvals', { status: 'PENDING', size: 50 })
  const rows = (query.data?.items ?? []).filter(({ operation, originBranch }) => CASH_REQUESTS.includes(operation) && originBranch === branch)
  const columns: readonly Column<Approval>[] = [
    { id: 'id', header: say('requests.id'), slot: 'metaEnd', cell: ({ approvalId }) => <Identifier value={approvalId} to={`/approvals/${approvalId}`} /> },
    { id: 'operation', header: say('requests.what'), slot: 'primary', cell: ({ operation }) => <strong>{name('op', operation)}</strong> },
    { id: 'maker', header: say('requests.maker'), slot: 'meta', cell: ({ maker }) => users.find(({ userId }) => userId === maker)?.name ?? maker },
    { id: 'at', header: say('requests.at'), slot: 'meta', cell: ({ requestedAt }) => <span className="nowrap">{formatDateTime(requestedAt, language)}</span> },
    { id: 'amount', header: say('requests.amount'), align: 'end', slot: 'amount', cell: ({ amount }) => amount !== null && <Money value={amount} currency="IDR" /> },
    { id: 'status', header: say('status'), slot: 'status', cell: ({ status }) => <StatusWord code={status} /> },
  ]
  if (!query.data) return null
  return (
    <Section title={say('requests')} note={String(rows.length)} flush={rows.length > 0}>
      {rows.length > 0 ? (
        <LedgerTable caption={say('requests')} columns={columns} rows={rows} rowKey={({ approvalId }) => approvalId} rowName={({ approvalId }) => approvalId} onOpen={({ approvalId }) => navigate(`/approvals/${approvalId}`)} />
      ) : (
        <p>{say(can('approval:decide') ? 'requests.none' : 'requests.noneRead')}</p>
      )}
    </Section>
  )
}

function BranchView({ branch }: { branch: string }) {
  const say = useT(words)
  const word = useT(common)
  const { user, can } = useSession()
  const cash = useRead('reports/branch-cash', { branch })
  const sessions = useRead('tills', { size: 100 })
  const tills = (sessions.data?.items ?? []).filter((till) => till.branch === branch)
  const open = tills.filter(({ status }) => status === 'OPEN')
  const rupiah = cash.data?.rows.find(({ currency }) => currency === 'IDR')
  const others = cash.data?.rows.filter(({ currency }) => currency !== 'IDR') ?? []
  const balancing = rupiah && sessions.data && balanceTills(tills, rupiah.tellers)
  const balanced = balancing !== undefined && isZero(balancing.difference)
  usePageMessage(balancing && (balanced ? { text: say('balance.message', { count: open.length }), tone: 'ok' } : { text: say('balance.message.off', { amount: formatMoney(balancing.difference, 'IDR') }), tone: 'fail' }))
  const closing = (till: Till) => till.status === 'OPEN' && can('till:supervise') && till.branch === user?.branch && <LinkButton to={till.userId === user?.userId ? '/till/close' : `/till/close/${till.userId}`}>{say('close.short')}</LinkButton>
  return (
    <Ready query={cash} permission="report:branch">
      {() =>
        rupiah === undefined ? (
          <EmptyState title={say('branch.none.title')}>{say('branch.none.body')}</EmptyState>
        ) : (
          <>
            <Section title={say('branch.cash')} note={say('branch.cash.note')}>
              <Position
                currency="IDR"
                terms={[
                  { label: say('vault'), value: rupiah.vault },
                  { label: say('tillsOpen', { count: open.length }), value: rupiah.tellers, sign: '+' },
                ]}
                total={{ label: say('branch.total'), value: rupiah.total }}
              />
            </Section>
            {balancing && (
              <Section title={say('balance')} note={<StatusWord code={balanced ? 'PASS' : 'FAIL'} />}>
                <Facts
                  items={[
                    { label: say('balance.records'), value: <Money value={balancing.records} currency="IDR" /> },
                    { label: say('balance.ledger'), value: <Money value={balancing.ledger} currency="IDR" /> },
                    { label: word('difference'), value: <strong data-balancing><Money value={balancing.difference} currency="IDR" /></strong> },
                    { label: say('balance.vault'), value: say('balance.vault.body'), wide: true },
                  ]}
                />
              </Section>
            )}
            <Requests branch={branch} />
            <Ready query={sessions} permission="till:read">
              {() =>
                tills.length > 0 ? (
                  <SessionTable title={say('tills')} note={say('tills.count', { open: open.length, closed: tills.length - open.length })} sessions={tills} named action={can('till:supervise') ? closing : undefined} />
                ) : (
                  <Section title={say('tills')} note="0">
                    <p>{say('tills.none')}</p>
                  </Section>
                )
              }
            </Ready>
            {others.length > 0 && (
              <Section title={say('foreign')} note={say('foreign.note')}>
                <Facts items={others.map(({ currency, vault }) => ({ label: currency, value: <Money value={vault} currency={currency} /> }))} />
              </Section>
            )}
          </>
        )
      }
    </Ready>
  )
}

/** Vault and tills of one branch. People of a branch see their own, finance and audit choose. */
export default function BranchCashPage() {
  const say = useT(words)
  const name = useNames()
  const language = useLanguage()
  const { user, can } = useSession()
  const [query, setQuery] = useQueryState()
  const day = useRead('system/business-day', {}).data
  const free = scopeOf(user?.role ?? '') === 'BANK'
  const branch = free ? (BRANCHES.find((code) => code === query.branch) ?? BRANCHES[0]!) : (user?.branch ?? '')
  return (
    <Page
      title={say('branch.title')}
      code="NXTIL04"
      sub={day && say('branch.sub', { branch: `${name('branch', branch)} ${branch}`, date: formatDate(day.businessDate, language) })}
      tools={can('till:operate') && <LinkButton to="/till">{say('till')}</LinkButton>}
    >
      <Sheet>
        {free && (
          <div className={styles.choice}>
            <Filter id="till-branch" label={say('till.branch')}>
              <Select id="till-branch" value={branch} onChange={(event) => setQuery({ branch: event.target.value })}>
                {BRANCHES.map((code) => (
                  <option key={code} value={code}>
                    {name('branch', code)} {code}
                  </option>
                ))}
              </Select>
            </Filter>
          </div>
        )}
        <BranchView key={branch} branch={branch} />
      </Sheet>
    </Page>
  )
}
