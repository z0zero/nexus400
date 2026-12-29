import { rolesWith } from '@/data/catalog'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import type { Journal, ParamsOf } from '@/data/contract'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { useRoleList } from '@/i18n/useRoleList'
import { usePageMessage } from '@/lib/dock'
import { formatDate, formatTime } from '@/lib/format'
import { navigate, useQueryState } from '@/lib/router'
import { ActAs } from '@/ui/ActAs'
import { LinkButton } from '@/ui/Button'
import { Select } from '@/ui/Field'
import { Filter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { SuspenseTable } from './tables'
import styles from './Payments.module.css'

const SIZE = 10

/** The journal keeps an English sentence, "BI-FAST from Synthetic Bank Synthetic Sender". Its two parts read in either language. */
function arrivalOf(narrative: string | null): { rail?: string; sender: string } {
  const text = narrative ?? ''
  const [, rail, sender] = /^(.+?) from (.+)$/.exec(text) ?? []
  return rail && sender ? { rail, sender } : { sender: text }
}

/** Incoming money that reached its account at once. */
function Credited() {
  const t = useT(words)
  const p = useT(posting)
  const language = useLanguage()
  const [query, setQuery] = useQueryState()
  const page = Number(query.credits) || 0
  const journals = useRead('journals', { txnCode: 'EXI', page, size: SIZE }, { keepPrevious: true })
  const columns: readonly Column<Journal>[] = [
    { id: 'reference', header: p('receipt.reference'), slot: 'metaEnd', cell: ({ reference }) => <Identifier value={reference} to={`/journal/${reference}`} /> },
    { id: 'about', header: t('incoming.from'), slot: 'primary', cell: ({ narrative }) => <strong>{arrivalOf(narrative).sender}</strong> },
    { id: 'rail', header: t('rail.single'), slot: 'meta', cell: ({ narrative }) => <span className="nowrap">{arrivalOf(narrative).rail}</span> },
    { id: 'at', header: t('incoming.at'), slot: 'meta', cell: ({ businessDate, postedAt }) => <span className="nowrap">{`${formatDate(businessDate, language)}, ${formatTime(postedAt)}`}</span> },
    { id: 'amount', header: t('amount.idr'), align: 'end', slot: 'amount', cell: ({ amount }) => <Money value={amount} currency="IDR" /> },
    { id: 'status', header: t('status'), slot: 'status', cell: ({ status }) => <StatusWord code={status} /> },
  ]
  return (
    <Section title={t('incoming.credited')} note={Boolean(journals.data?.total) && t('incoming.count', { count: journals.data?.total ?? 0 })} flush={Boolean(journals.data?.total)}>
      <Ready query={journals} permission="journal:read">
        {({ items, total }) =>
          total === 0 ? (
            <p>{t('incoming.none')}</p>
          ) : (
            <>
              <LedgerTable caption={t('incoming.credited')} columns={columns} rows={items} rowKey={({ reference }) => reference} rowName={({ reference }) => reference} onOpen={({ reference }) => navigate(`/journal/${reference}`)} />
              <Pagination page={page} size={SIZE} total={total} onPage={(next) => setQuery({ credits: next ? String(next) : undefined })} />
            </>
          )
        }
      </Ready>
    </Section>
  )
}

function Suspense() {
  const t = useT(words)
  const word = useT(common)
  const [query, setQuery] = useQueryState()
  const page = Number(query.items) || 0
  const status = query.status === 'RESOLVED' || query.status === 'ALL' ? query.status : 'OPEN'
  const items = useRead('suspense', { status: status === 'ALL' ? undefined : status, page, size: SIZE } as ParamsOf<'suspense'>, { keepPrevious: true })
  const open = useRead('suspense', { status: 'OPEN', size: 1 }).data?.total
  usePageMessage(open === undefined ? undefined : open > 0 ? { text: t('suspense.open', { count: open }), tone: 'wait' } : { text: t('suspense.clear'), tone: 'ok' })
  return (
    <Section title={t('suspense')} note={t('suspense.note')} flush={items.data !== undefined}>
      <Ready query={items} permission="recon:read">
        {({ items: rows, total }) => (
          <>
            <div className={styles.choiceBar}>
              <Filter id="suspense-status" label={t('status')}>
                <Select id="suspense-status" value={status} onChange={(event) => setQuery({ status: event.target.value === 'OPEN' ? undefined : event.target.value, items: undefined })}>
                  <option value="OPEN">{word('status.OPEN')}</option>
                  <option value="RESOLVED">{word('status.RESOLVED')}</option>
                  <option value="ALL">{t('orders.any')}</option>
                </Select>
              </Filter>
            </div>
            {total === 0 ? (
              <EmptyState title={t(status === 'OPEN' ? 'suspense.none' : 'orders.noneFiltered')}>{t('suspense.noneBody')}</EmptyState>
            ) : (
              <>
                <SuspenseTable caption={t('suspense')} items={rows} />
                <Pagination page={page} size={SIZE} total={total} onPage={(next) => setQuery({ items: next ? String(next) : undefined })} />
              </>
            )}
          </>
        )}
      </Ready>
    </Section>
  )
}

/** The page stays useful for a teller, who sees what was credited, so this names the people who see the rest. */
function SuspenseClosed() {
  const t = useT(words)
  const { candidatesFor } = useSession()
  const text = t('suspense.closed', { roles: useRoleList()(rolesWith('recon:read')) })
  usePageMessage({ text })
  return (
    <Section title={t('suspense')}>
      <p>{text}</p>
      <ActAs users={candidatesFor('suspense:resolve')} />
    </Section>
  )
}

/** Money from other banks: what waits for a decision first, then what arrived without help. */
export default function IncomingPage() {
  const t = useT(words)
  const { can } = useSession()
  return (
    <Page title={t('incoming')} code="NXPAY09" sub={t('incoming.sub')} tools={can('journal:read') && <LinkButton to="/payments/channels?channel=RAIL">{t('incoming.send')}</LinkButton>}>
      <Sheet>
        {can('recon:read') ? <Suspense /> : <SuspenseClosed />}
        {can('journal:read') && <Credited />}
      </Sheet>
    </Page>
  )
}
