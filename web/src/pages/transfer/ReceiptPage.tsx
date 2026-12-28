import type { PageProps } from '@/app/area'
import type { JournalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { journal } from '@/i18n/journal.id'
import { transfer } from '@/i18n/transfer.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatAccountNo, formatDate, formatDateTime } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { formatMoney, formatMoneyWithSymbol } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { COMPARE, useMedia } from '@/lib/useMedia'
import { amountInWords } from '@/lib/words'
import { JournalEntries, remarkOf, useEntryLines } from '@/pages/journal/lines'
import { AccountName } from '@/ui/AccountName'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Panel } from '@/ui/terminal/Panel'
import { Output, Text } from '@/ui/terminal/parts'
import { TerminalEntries } from '@/ui/terminal/TerminalEntries'
import { transferDesk } from './desk'
import styles from './Transfer.module.css'

const RECEIPT_FORM = 'receipt-5250'

/** Built from the stored journal, not from what was typed, so it reads the same tomorrow. */
function Receipt({ receipt }: { receipt: JournalDetail }) {
  const t = useT(transfer)
  const name = useNames()
  const language = useLanguage()
  const { mode, users } = useSession()
  const person = (userId: string) => users.find((user) => user.userId === userId)?.name ?? userId
  const { reference, amount, currency, lines, checker, reversedBy } = receipt
  const accounts = lines.filter((line) => line.accountNo && line.balanceAfter)
  const party = (drCr: 'D' | 'C') => {
    const line = accounts.find((candidate) => candidate.drCr === drCr)
    return line?.accountNo && (
      <>
        <AccountName accountNo={line.accountNo} fallback={line.glName} />, <Identifier value={line.accountNo} />
      </>
    )
  }
  return (
    <Sheet>
      <Section title={t('receipt.reference')} note={<StatusWord code={receipt.status} />} actions={<ProvenanceTag mode={mode ?? 'PENDING'} />}>
        <p className={styles.reference}>{reference}</p>
        {reversedBy && <p>{t('receipt.reversed', { reference: reversedBy })}</p>}
      </Section>
      <Section title={t('title')}>
        <Facts
          layout="pairs"
          items={[
            { label: t('receipt.from'), value: party('D') },
            { label: t('receipt.to'), value: party('C') },
            { label: t('receipt.amount'), value: <strong>{formatMoneyWithSymbol(amount, currency)}</strong> },
            { label: t('receipt.words'), value: amountInWords(amount, currency, language) },
            Boolean(remarkOf(receipt)) && { label: t('narrative'), value: remarkOf(receipt) },
            { label: t('receipt.posted'), value: formatDateTime(receipt.postedAt, language) },
            { label: t('receipt.businessDate'), value: formatDate(receipt.businessDate, language) },
            { label: t('channel'), value: name('channel', receipt.channel) },
            { label: t('receipt.maker'), value: person(receipt.maker) },
            checker !== null && { label: t('receipt.checker'), value: person(checker) },
          ]}
        />
      </Section>
      <Section title={t('entries.short')} flush>
        <JournalEntries title={t('entries.short')} lines={lines} />
      </Section>
      <Section title={t('receipt.balances')} note={t('receipt.balancesNote')}>
        <Facts
          layout="pairs"
          items={accounts.map((line) => ({ label: formatAccountNo(line.accountNo ?? ''), value: <strong data-balance={line.accountNo}>{formatMoneyWithSymbol(line.balanceAfter ?? '0.00', line.currency)}</strong> }))}
        />
      </Section>
    </Sheet>
  )
}

function ReceiptPanel({ receipt, message, active }: { receipt: JournalDetail; message: Message; active: boolean }) {
  const t = useT(transfer)
  const language = useLanguage()
  const name = useNames()
  const toLines = useEntryLines()
  const { reference, amount, currency, lines } = receipt
  return (
    <Panel id={RECEIPT_FORM} code="NXTRF03" title={t('panel.receipt')} message={message} enter={t('newTransfer')} onEnter={() => navigate('/transfer')} confirms={active}>
      <Text row={4} colour="blu">
        {t('panel.done')}
      </Text>
      <Output row={6} label={t('receipt.reference')} colour="wht">
        {reference}
      </Output>
      <Output row={7} label={t('receipt.posted')}>{formatDateTime(receipt.postedAt, language)}</Output>
      <Output row={8} label={t('receipt.businessDate')}>{formatDate(receipt.businessDate, language)}</Output>
      <Output row={9} label={t('channel')}>{name('channel', receipt.channel)}</Output>
      <Output row={10} label={t('amount', { currency })} width={18} end>
        {formatMoney(amount, currency)}
      </Output>
      <Output row={11} label={t('narrative')}>{receipt.narrative}</Output>
      <TerminalEntries row={13} currency={currency} lines={toLines(lines)} />
    </Panel>
  )
}

export default function ReceiptPage({ params }: PageProps) {
  const reference = params.reference ?? ''
  const t = useT(transfer)
  const word = useT(common)
  const say = useT(journal)
  const { user } = useSession()
  const desk = transferDesk(user?.userId ?? '')
  const { era, compare } = useStore(desk.view)
  const wide = useMedia(COMPARE)
  const query = useRead('journals/{reference}', { reference })
  const receipt = query.data
  const replayed = useStore(desk.intent).phase
  const both = wide && compare
  const inTerminal = era === '5250'

  const message: Message = receipt?.reversedBy
    ? { text: t('receipt.reversed', { reference: receipt.reversedBy }) }
    : { text: replayed.at === 'DONE' && replayed.result.replayed && replayed.result.reference === reference ? t('message.replayed', { reference }) : t('message.posted', { reference }), tone: 'ok' }
  usePageMessage(receipt && message)
  usePrimaryAction({ label: t('newTransfer'), run: () => navigate('/transfer') })
  // Side by side there is nothing to turn: both receipts are in view and neither has fields.
  useKeys(both ? [] : [{ key: 'F9', label: word(inTerminal ? 'key.eraWeb' : 'key.era5250'), run: () => desk.view.set({ era: inTerminal ? 'web' : '5250', compare }) }])

  return (
    <Page
      title={t('receipt.title')}
      code="NXTRF03"
      sub={t('receipt.sub')}
      tools={
        <ButtonRow>
          <LinkButton to={`/journal/${reference}`}>{t('receipt.open')}</LinkButton>
          <Button onClick={() => window.print()}>{word('print')}</Button>
        </ButtonRow>
      }
    >
      <Ready
        query={query}
        permission="journal:read"
        missing={
          <Sheet>
            <EmptyState title={say('transaction.missing', { reference })}>{say('transaction.missingBody')}</EmptyState>
          </Sheet>
        }
      >
        {(data) => (
          <div className={both ? styles.splitReceipt : styles.single}>
            {(both || !inTerminal) && <Receipt receipt={data} />}
            {(both || inTerminal) && (
              <div className={styles.terminal}>
                <ReceiptPanel receipt={data} message={message} active={inTerminal} />
              </div>
            )}
          </div>
        )}
      </Ready>
    </Page>
  )
}
