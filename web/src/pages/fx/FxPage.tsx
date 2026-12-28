import { useParameter } from '@/data/parameters'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate, formatDay } from '@/lib/format'
import { add, compare, formatMoneyWithSymbol, isZero, subtract } from '@/lib/money'
import { navigate, useQueryState } from '@/lib/router'
import { DRAWER, NARROW, useMedia } from '@/lib/useMedia'
import { JournalTable } from '@/pages/journal/JournalTable'
import { LinkButton } from '@/ui/Button'
import { LineSeries } from '@/ui/charts/Plot'
import { seriesColour } from '@/ui/charts/series'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { OwnRequests } from '@/ui/posting/OwnRequests'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Statement } from '@/ui/Statement'
import { StatusWord } from '@/ui/StatusWord'
import { Segments } from '@/ui/Tabs'
import { changeText, CURRENCIES, inRupiah, positionOf, rateDifference, rateText, type DatedRate, type Rate } from './rules'
import styles from './Fx.module.css'

/** The newest dates of one currency, as many as the chart can still tell apart. */
const HISTORY = 60
const LISTED = 8
const REQUESTS = ['FX_DEAL', 'FX_RATE_SET'] as const
const negated = (value: string) => subtract('0.00', value)
const isListed = (code: string): code is (typeof CURRENCIES)[number] => CURRENCIES.some((currency) => currency === code)
const magnitude = (value: string) => (compare(value, '0.00') < 0 ? negated(value) : value)

/** Newest first, as the contract sorts it. The row after a rate is the one before it in time. */
const changeOf = (history: readonly Rate[], { currency, rateDate, mid }: Rate): string | undefined => {
  const before = history.find((row) => row.currency === currency && row.rateDate < rateDate)
  return before && changeText(rateDifference(mid, before.mid))
}

function Board({ rates, history, maxAge }: { rates: readonly DatedRate[]; history: readonly Rate[]; maxAge: string | undefined }) {
  const t = useT(fx)
  const language = useLanguage()
  const narrow = useMedia(NARROW)
  const drawer = useMedia(DRAWER)
  const columns: readonly Column<DatedRate>[] = [
    { id: 'currency', header: t('col.currency'), slot: 'primary', cell: ({ currency }) => <><strong>{currency}</strong> {isListed(currency) && t(`currency.${currency}`)}</> },
    // A receipt row has no room for the columns, but a teller must read both sides at once.
    ...(narrow ? ([{ id: 'sides', header: t('board.both'), slot: 'meta', cell: ({ buy, sell }) => t('board.sides', { buy: rateText(buy), sell: rateText(sell) }) }] satisfies Column<DatedRate>[]) : []),
    { id: 'date', header: t('col.date'), slot: 'metaEnd', cell: ({ rateDate }) => <span className="nowrap">{formatDate(rateDate, language)}</span> },
    { id: 'buy', header: t('col.buy'), align: 'end', cell: ({ buy }) => <strong>{rateText(buy)}</strong> },
    { id: 'mid', header: t('col.mid'), align: 'end', slot: 'amount', cell: ({ mid }) => rateText(mid) },
    { id: 'sell', header: t('col.sell'), align: 'end', cell: ({ sell }) => <strong>{rateText(sell)}</strong> },
    { id: 'spread', header: t('col.spread'), align: 'end', cell: ({ buy, sell }) => rateText(rateDifference(sell, buy)) },
    // A tablet has no room for it, and the history below says it for every date.
    ...(drawer ? [] : ([{ id: 'change', header: t('col.change'), align: 'end', cell: (rate) => changeOf(history, rate) }] satisfies Column<DatedRate>[])),
    { id: 'state', header: t('col.state'), slot: 'status', cell: ({ usable }) => <span className="nowrap"><StatusWord code={usable ? 'ACTIVE' : 'EXPIRED'} word={usable ? t('state.usable') : t('state.old')} /></span> },
  ]
  return (
    <Section title={t('board')} note={maxAge && t('board.note', { days: maxAge })} flush>
      <LedgerTable caption={t('board')} columns={columns} rows={rates} rowKey={({ currency }) => currency} rowName={({ currency }) => currency} />
    </Section>
  )
}

function History() {
  const t = useT(fx)
  const language = useLanguage()
  const [filters, setFilters] = useQueryState()
  const currency = CURRENCIES.find((code) => code === filters.currency) ?? CURRENCIES[0]
  const { data } = useRead('fx/rates/history', { currency, size: HISTORY }, { keepPrevious: true })
  if (!data) return null
  const rows = data.items.filter((rate) => rate.currency === currency)
  const inTime = rows.toReversed()
  const series = (['sell', 'mid', 'buy'] as const).map((side) => ({
    id: side,
    label: t(`col.${side}`),
    colour: { buy: seriesColour(1), mid: 'var(--neutral)', sell: seriesColour(2) }[side],
    values: inTime.map((rate) => Number(rate[side])),
    texts: inTime.map((rate) => rateText(rate[side])),
  }))
  const columns: readonly Column<Rate>[] = [
    { id: 'date', header: t('col.date'), slot: 'primary', cell: ({ rateDate }) => <span className="nowrap">{formatDate(rateDate, language)}</span> },
    { id: 'buy', header: t('col.buy'), align: 'end', slot: 'meta', cell: ({ buy }) => rateText(buy) },
    { id: 'mid', header: t('col.mid'), align: 'end', slot: 'amount', cell: ({ mid }) => rateText(mid) },
    { id: 'sell', header: t('col.sell'), align: 'end', slot: 'metaEnd', cell: ({ sell }) => rateText(sell) },
    { id: 'change', header: t('col.change'), align: 'end', cell: (rate) => changeOf(rows, rate) },
  ]
  return (
    <Section
      title={t('history')}
      note={data.total > rows.length && rows.length > 0 ? t('history.newest', { count: rows.length, total: data.total }) : t('history.count', { count: rows.length })}
      flush
    >
      <div className={styles.chart}>
        <Segments label={t('history.currency')} value={currency} options={CURRENCIES.map((value) => ({ value, label: value }))} onChange={(value) => setFilters({ currency: value === CURRENCIES[0] ? undefined : value })} />
        {rows.length > 1 && (
          <LineSeries
            around
            tabled
            label={t('history.chart', { currency })}
            unit={t('history.unit', { currency })}
            categoryHeader={t('col.date')}
            categories={inTime.map(({ rateDate }) => formatDate(rateDate, language))}
            ticks={inTime.map(({ rateDate }) => formatDay(rateDate, language))}
            series={series}
          />
        )}
        {rows.length > 1 && <p className="help">{t('history.axis')}</p>}
      </div>
      <LedgerTable caption={t('history.table', { currency })} columns={columns} rows={rows} rowKey={({ rateDate }) => rateDate} rowName={({ rateDate }) => formatDate(rateDate, language)} tabular />
    </Section>
  )
}

/** Only the ledger knows the position. It is read by finance and audit. */
function ExchangePosition({ rates }: { rates: readonly DatedRate[] }) {
  const t = useT(fx)
  const { data } = useRead('gl/trial-balance', {})
  if (!data) return null
  const { open, paid } = positionOf(data.rows)
  const rows = open.map(({ currency, open: amount }) => {
    const rate = rates.find((one) => one.currency === currency)
    return { id: currency, currency, amount, rate, value: rate ? inRupiah(amount, rate.mid) : '0.00' }
  })
  if (rows.length === 0 && isZero(paid)) {
    return (
      <Section title={t('position')} note={t('position.note')}>
        <p>{t('position.none')}</p>
      </Section>
    )
  }
  const bought = compare(paid, '0.00') >= 0
  return (
    <Section title={t('position')} note={t('position.note')} actions={<LinkButton to="/ledger/1310">{t('position.ledger', { gl: '1310' })}</LinkButton>} flush>
      <Statement
        caption={t('position.part')}
        header={t('position.amount')}
        currency="IDR"
        rows={[
          ...rows.map(({ id, currency, amount, rate, value }) => ({
            id,
            label: t(compare(amount, '0.00') > 0 ? 'position.long' : 'position.short', { currency }),
            detail: rate && t('position.basis', { amount: formatMoneyWithSymbol(magnitude(amount), currency), rate: rateText(rate.mid) }),
            value,
          })),
          { id: 'paid', label: t(bought ? 'position.paid' : 'position.received'), detail: t('position.paid.basis'), value: negated(paid) },
        ]}
        total={{ label: t('position.result'), value: subtract(add(...rows.map(({ value }) => value)), paid) }}
      />
      <p className={styles.help}>{t('position.help')}</p>
    </Section>
  )
}

function Deals() {
  const t = useT(fx)
  const { can } = useSession()
  const { data } = useRead('journals', { txnCode: 'FXD', size: LISTED })
  if (!data) return null
  const who = !can('fx:deal') && t('deal.who')
  return (
    <Section title={t('deals')} note={<>{t('deals.note', { count: data.total })}{who && <><br />{who}</>}</>} actions={data.total > LISTED && <LinkButton to="/journal?type=FXD">{t('deals.all')}</LinkButton>} flush={data.total > 0}>
      {data.total > 0 ? <JournalTable rows={data.items} /> : <p>{t('deals.none')}</p>}
    </Section>
  )
}

export default function FxPage() {
  const t = useT(fx)
  const language = useLanguage()
  const { can } = useSession()
  const query = useRead('fx/rates', {})
  const history = useRead('fx/rates/history', { size: 200 })
  const maxAge = useParameter('fx.rate.maxAgeDays')
  const rates = query.data?.items ?? []
  const unusable = rates.filter(({ usable }) => !usable).length
  const newest = rates.filter(({ usable }) => usable).map(({ rateDate }) => rateDate).toSorted().at(-1)

  usePageMessage(unusable > 0 ? { text: t('message.unusable', { count: unusable }), tone: 'fail' } : newest ? { text: t('message.ok', { date: formatDate(newest, language) }) } : undefined)
  usePrimaryAction(can('fx:deal') ? { label: t('deal.new'), run: () => navigate('/fx/deal') } : can('fx:rate') ? { label: t('rate.new'), run: () => navigate('/fx/rate') } : undefined)

  return (
    <Page title={t('title')} code="NXFXD01" sub={t('sub')}>
      <OwnRequests operations={REQUESTS} />
      <Sheet>
        <Ready query={query} permission="params:read">
          {({ items }) =>
            items.length === 0 ? (
              <EmptyState title={t('board.empty')}>{t('board.emptyBody')}</EmptyState>
            ) : (
              <>
                <Board rates={items} history={history.data?.items ?? []} maxAge={maxAge} />
                <History />
                {can('gl:read') && <ExchangePosition rates={items} />}
                {can('journal:read') && <Deals />}
              </>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
