import type { PageProps } from '@/app/area'
import type { JournalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { transfer } from '@/i18n/transfer.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { JournalEntries, useEntryLines } from '@/pages/journal/lines'
import { useRemark } from '@/i18n/useRemark'
import { AccountName } from '@/ui/AccountName'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { Identifier } from '@/ui/Identifier'
import { EraReceipt } from '@/ui/posting/EraPage'
import { useEras } from '@/ui/posting/eras'
import { ReceiptSheet } from '@/ui/posting/ReceiptSheet'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Panel } from '@/ui/terminal/Panel'
import { Output, Text } from '@/ui/terminal/parts'
import { TerminalEntries } from '@/ui/terminal/TerminalEntries'
import { transferDesk, transferEras } from './desk'

const RECEIPT_FORM = 'receipt-5250'

function Receipt({ receipt }: { receipt: JournalDetail }) {
  const p = useT(posting)
  const remarkOf = useRemark()
  const remark = remarkOf(receipt)
  const accountOn = (drCr: 'D' | 'C') => receipt.lines.find((line) => line.accountNo && line.drCr === drCr)
  const party = (drCr: 'D' | 'C') => {
    const line = accountOn(drCr)
    return line?.accountNo && (
      <>
        <AccountName accountNo={line.accountNo} fallback={line.glName} />, <Identifier value={line.accountNo} />
      </>
    )
  }
  const paying = accountOn('D')?.accountNo
  return (
    <ReceiptSheet
      journal={receipt}
      facts={[
        { label: p('from'), value: party('D') },
        { label: p('to'), value: party('C') },
        remark !== '' && { label: p('receipt.description'), value: remark },
      ]}
      entries={<JournalEntries title={p('entries.short')} lines={receipt.lines} />}
      balancesOf={paying ? [paying] : []}
    />
  )
}

function ReceiptPanel({ receipt, message, active }: { receipt: JournalDetail; message: Message; active: boolean }) {
  const t = useT(transfer)
  const p = useT(posting)
  const language = useLanguage()
  const name = useNames()
  const toLines = useEntryLines()
  const remarkOf = useRemark()
  const { reference, amount, currency, lines } = receipt
  return (
    <Panel id={RECEIPT_FORM} code="NXTRF03" title={t('panel.receipt')} message={message} enter={t('newTransfer')} onEnter={() => navigate('/transfer')} confirms={active}>
      <Text row={4} colour="blu">
        {t('panel.done')}
      </Text>
      <Output row={6} label={p('receipt.reference')} colour="wht">
        {reference}
      </Output>
      <Output row={7} label={p('receipt.posted')}>{formatDateTime(receipt.postedAt, language)}</Output>
      <Output row={8} label={p('receipt.businessDate')}>{formatDate(receipt.businessDate, language)}</Output>
      <Output row={9} label={p('receipt.channel')}>{name('channel', receipt.channel)}</Output>
      <Output row={10} label={t('amount', { currency })} width={18} end>
        {formatMoney(amount, currency)}
      </Output>
      <Output row={11} label={p('receipt.description')}>{remarkOf(receipt)}</Output>
      <TerminalEntries row={13} currency={currency} lines={toLines(lines)} />
    </Panel>
  )
}

export default function ReceiptPage({ params }: PageProps) {
  const reference = params.reference ?? ''
  const t = useT(transfer)
  const p = useT(posting)
  const word = useT(common)
  const { user } = useSession()
  const eras = useEras('transfer', transferEras)
  const { phase } = useStore(transferDesk(user?.userId ?? '').intent)
  const query = useRead('journals/{reference}', { reference })
  const receipt = query.data

  const replayed = phase.at === 'DONE' && phase.result.replayed && phase.result.reference === reference
  const message: Message = receipt?.reversedBy ? { text: p('receipt.reversed', { reference: receipt.reversedBy }) } : { text: p(replayed ? 'message.replayed' : 'message.posted', { reference }), tone: 'ok' }
  usePageMessage(receipt && message)
  usePrimaryAction({ label: t('newTransfer'), run: () => navigate('/transfer') })
  return (
    <Page
      title={t('receipt.title')}
      code="NXTRF03"
      sub={p('receipt.sub')}
      tools={
        <ButtonRow>
          <LinkButton to={`/journal/${reference}`}>{p('receipt.open')}</LinkButton>
          <Button onClick={() => window.print()}>{word('print')}</Button>
        </ButtonRow>
      }
    >
      <Ready
        query={query}
        permission="journal:read"
        missing={
          <Sheet>
            <EmptyState title={p('receipt.missing', { reference })}>{p('receipt.missingBody')}</EmptyState>
          </Sheet>
        }
      >
        {(data) => <EraReceipt eras={eras} paper={<Receipt receipt={data} />} terminal={(active) => <ReceiptPanel receipt={data} message={message} active={active} />} />}
      </Ready>
    </Page>
  )
}
