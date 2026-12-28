import { useState } from 'react'
import { operationOf, operationsOn } from '@/data/catalog'
import type { CommandSender } from '@/data/client'
import { useBank } from '@/data/context'
import type { ServiceChannel } from '@/data/contract'
import { freshIntent } from '@/data/intent'
import { useT, useText } from '@/i18n/core'
import { errorEntry, errorText } from '@/i18n/errors'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { formatTime } from '@/lib/format'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { useQueryState } from '@/lib/router'
import { useStore } from '@/lib/store'
import { Button, ButtonRow } from '@/ui/Button'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { rupiah } from '@/ui/posting/checks'
import { useEntries } from '@/ui/posting/useEntries'
import { useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Tabs } from '@/ui/Tabs'
import { CHANNELS, EXAMPLES, recordingAdapter, repeat } from './adapters'
import { exchanges, paymentDesk, type Exchange } from './desks'
import { PaymentFields, useParties } from './PaymentFields'
import { checkRequest, EMPTY_PAYMENT, feeFor, FIELDS, limitOn, linesFor, payloadFor, tidyPayment, type PaymentOperation } from './rules'
import styles from './Payments.module.css'

const CODE = 'NXPAY11'
const FORM = 'channel'
const pathOf = (operation: string) => `/api/v1/commands/${operationOf(operation)?.path ?? ''}`
type OrderStatus = 'SENT' | 'SETTLED' | 'REJECTED' | 'IN_DOUBT'
const TONE = { SENT: 'wait', SETTLED: 'ok', REJECTED: 'fail', IN_DOUBT: 'unknown' } as const
const canShow = (operation: string): operation is PaymentOperation => operation in FIELDS

/** The request the way the adapter puts it on the wire, so that it can be compared with the API contract. */
function Request({ operation, channel, requestKey, body }: { operation: PaymentOperation; channel: ServiceChannel; requestKey: string; body: object }) {
  const t = useT(words)
  return (
    <div className={styles.block}>
      <h2 className={styles.blockHead}>{t('request')}</h2>
      <pre className={styles.wire} tabIndex={0} role="group" aria-label={t('request')}>{`POST ${pathOf(operation)}\nX-Nexus-Channel: ${channel}\nIdempotency-Key: ${requestKey}\n\n${JSON.stringify(body, null, 2)}`}</pre>
    </div>
  )
}

/** Where the answer leads: the order, the suspense item, or the journal. */
function AnswerLink({ entry: { detail, reference } }: { entry: Exchange }) {
  if (detail?.orderId) return <Identifier value={detail.orderId} to={`/payments/orders/${detail.orderId}`} />
  if (detail?.suspenseId) return <Identifier value={detail.suspenseId} to={`/payments/incoming/${detail.suspenseId}`} />
  return reference ? <Identifier value={reference} to={`/journal/${reference}`} /> : null
}

/** What an answer means for the money, in one sentence. */
function useMeaning(): (entry: Exchange) => string {
  const t = useT(words)
  const text = useText()
  return ({ status, error, replayed, detail }) => {
    if (error) return `${text(errorText(error))} ${errorEntry(error).code}`
    if (status === 'UNKNOWN') return t('answer.UNKNOWN')
    if (status === 'NOT_SENT') return t('answer.NOT_SENT')
    if (replayed) return t('answer.replayed')
    if (detail?.suspenseId) return t('answer.suspense')
    return detail?.orderStatus ? t(`answer.${detail.orderStatus as OrderStatus}`) : t('answer.POSTED')
  }
}

function Answers() {
  const t = useT(words)
  const name = useNames()
  const meaning = useMeaning()
  const { client, cache } = useBank()
  const entries = useStore(exchanges())
  const [busy, setBusy] = useState('')
  const again = async (entry: Exchange) => {
    if (busy) return
    setBusy(entry.id)
    try {
      await repeat(client, entry)
      await cache.refresh()
    } finally {
      setBusy('')
    }
  }
  const columns: readonly Column<Exchange>[] = [
    { id: 'at', header: t('answer.at'), slot: 'meta', width: '88px', cell: ({ at }) => formatTime(at) },
    {
      id: 'request',
      header: t('request.short'),
      slot: 'primary',
      cell: ({ operation, channel }) => (
        <>
          <strong>{name('op', operation)}</strong> <span className="help">{name('channel', channel)}</span>
        </>
      ),
    },
    { id: 'status', header: t('answer'), slot: 'status', cell: ({ status }) => <StatusWord code={status === 'NOT_SENT' ? 'FAILED' : status} word={status === 'NOT_SENT' ? t('answer.notSent') : undefined} /> },
    { id: 'meaning', header: t('answer.meaning'), slot: 'meta', width: '32%', cell: meaning },
    { id: 'link', header: t('answer.link'), slot: 'amount', cell: (entry) => <span className={styles.evidence}><AnswerLink entry={entry} /></span> },
    {
      id: 'again',
      header: t('answer.repeat'),
      slot: 'action',
      cell: (entry) => (
        <Button busy={busy === entry.id} onClick={() => void again(entry)}>
          {t('answer.again')}
        </Button>
      ),
    },
  ]
  return (
    <Section title={t('answers')} note={t('answers.note')} flush={entries.length > 0}>
      {entries.length === 0 ? <p>{t('answers.none')}</p> : <LedgerTable caption={t('answers')} columns={columns} rows={entries} rowKey={({ id }) => id} rowName={({ operation, at }) => `${name('op', operation)}, ${formatTime(at)}`} />}
    </Section>
  )
}

interface AdapterProps {
  channel: ServiceChannel
  operation: PaymentOperation
  adapters: CommandSender
  onChannel: (channel: ServiceChannel) => void
  onOperation: (operation: PaymentOperation) => void
}

function Adapter({ channel, operation, adapters, onChannel, onOperation }: AdapterProps) {
  const t = useT(words)
  const p = useT(posting)
  const name = useNames()
  const toEntries = useEntries()
  const [sender] = useState(() => recordingAdapter(adapters, channel))
  const [answered, setAnswered] = useState<Exchange>()
  const meaning = useMeaning()
  const desk = paymentDesk(operation, channel)
  const work = useWork({
    desk,
    empty: EMPTY_PAYMENT,
    operation,
    channel,
    sender,
    tidy: tidyPayment,
    payload: (draft) => payloadFor(operation, draft),
    check: async (draft) => checkRequest(operation, draft),
    onPosted: () => {
      setAnswered(exchanges().get()[0])
      desk.intent.set(freshIntent()) // the answer stands in the list below; the next press of Enter is a new request
      document.getElementById('channel-answers')?.focus()
    },
  })
  const { draft, intent } = work
  const parties = useParties(operation, draft)
  const amount = rupiah(draft.amount)
  const lines = toEntries(linesFor(operation, draft, parties))
  const entries = <Entries title={p('entries')} currency="IDR" lines={lines} waiting={p('entries.waiting')} />
  const limit = limitOn(channel, operation)
  const fee = feeFor(operation, draft)
  // Blank fields are not part of a request, so they do not show here either.
  const body = Object.fromEntries(Object.entries(payloadFor(operation, draft)).filter(([name, value]) => value !== '' && (name !== 'amount' || amount !== undefined)))
  const request = <Request operation={operation} channel={channel} requestKey={intent.requestKey} body={body} />
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('channels')}
      code={CODE}
      sub={t('channels.sub')}
      back="/payments"
      resting={answered ? { text: meaning(answered), tone: TONE[(answered.detail?.orderStatus ?? 'SETTLED') as OrderStatus] } : { text: t('channels.message') }}
      reviewLabel={t('channels.review')}
      before={
        <div className={styles.adapter}>
          <p className={styles.synthetic}>{t('channels.synthetic')}</p>
          <Tabs label={t('channel')} tabs={CHANNELS.map((id) => ({ id, label: name('channel', id) }))} selected={channel} onSelect={onChannel}>
            <p className={styles.adapterText}>
              {t(`channel.${channel}`)} {limit && t('channel.limit', limit)}
            </p>
          </Tabs>
        </div>
      }
      review={
        amount === undefined
          ? undefined
          : {
              title: t('channels.review.title'),
              post: t('channels.send'),
              policy: { needsApproval: false, text: '' },
              facts: [
                { label: t('channel'), value: name('channel', channel) },
                { label: t('request.short'), value: name('op', operation) },
                { label: p('amount'), value: <strong>{formatMoneyWithSymbol(amount, 'IDR')}</strong> },
                operation !== 'INCOMING_CREDIT' && { label: p('fee'), value: isZero(fee) ? p('fee.none') : formatMoneyWithSymbol(fee, 'IDR') },
              ],
              children: request,
            }
      }
      aside={
        <>
          {request}
          {entries}
          <div className={styles.block}>
            <Facts layout="pairs" items={[{ label: t('request.identity'), value: t('request.service') }, { label: t('request.key'), value: t('request.key.text') }]} />
          </div>
        </>
      }
      after={
        <div className={styles.below} id="channel-answers" tabIndex={-1} aria-label={t('answers')} role="group">
          <Sheet>
            <Answers />
          </Sheet>
        </div>
      }
    >
      <FieldRow id="channel-operation" label={t('request.short')}>
        <Select id="channel-operation" value={operation} disabled={work.readOnly} onChange={(event) => onOperation(event.target.value as PaymentOperation)}>
          {operationsOn(channel).filter(canShow).map((code) => (
            <option key={code} value={code}>
              {name('op', code)}
            </option>
          ))}
        </Select>
      </FieldRow>
      {!work.readOnly && (
        <div className={styles.examples} role="group" aria-labelledby="channel-examples">
          <span id="channel-examples">{t('examples')}</span>
          <ButtonRow>
            {EXAMPLES[operation].map((example) => (
              <Button key={example.name} onClick={() => work.change(example.draft)}>
                {t(`example.${example.name}`)}
              </Button>
            ))}
          </ButtonRow>
        </div>
      )}
      <PaymentFields id={FORM} operation={operation} work={work} parties={parties} />
    </WorkPage>
  )
}

/** A visitor speaks for the cash machine, the apps and the rails. Nothing here is connected to a real network. */
export default function ChannelsPage() {
  const t = useT(words)
  const { client } = useBank()
  const [query, setQuery] = useQueryState()
  const channel = CHANNELS.find((candidate) => candidate === query.channel) ?? 'ATM'
  const operations = operationsOn(channel).filter(canShow)
  const operation = operations.find((candidate) => candidate === query.operation) ?? operations[0]!
  const adapters = client.demo?.senderAs()
  if (!adapters)
    return (
      <Page title={t('channels')} code={CODE} sub={t('channels.sub')}>
        <Sheet>
          <EmptyState title={t('channels.server')}>{t('channels.serverBody')}</EmptyState>
        </Sheet>
      </Page>
    )
  return (
    <Adapter
      key={`${channel}.${operation}`}
      channel={channel}
      operation={operation}
      adapters={adapters}
      onChannel={(next) => setQuery({ channel: next, operation: undefined })}
      onOperation={(next) => setQuery({ operation: next })}
    />
  )
}
