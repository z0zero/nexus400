import type { PageProps } from '@/app/area'
import type { JournalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { formatDecimal, formatMoney, formatMoneyWithSymbol, isZero, subtract, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { COMPARE, useMedia } from '@/lib/useMedia'
import { JournalEntries, remarkOf, useEntryLines } from '@/pages/journal/lines'
import { AccountName } from '@/ui/AccountName'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { countedAmount, RUPIAH_NOTES, type Pieces } from '@/ui/DenominationCount'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { ReceiptSheet } from '@/ui/posting/ReceiptSheet'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Panel } from '@/ui/terminal/Panel'
import { Output, Text } from '@/ui/terminal/parts'
import { TerminalEntries } from '@/ui/terminal/TerminalEntries'
import { cashDesk, tillView, type CountedNotes } from './desk'
import type { CashKind } from './rules'
import styles from './Till.module.css'

const CODE = 'NXCSH03'
const FORM = 'cash-receipt-5250'
const CASH: Readonly<Record<string, CashKind>> = { DEP: 'deposit', WDL: 'withdrawal' }
const isShown = ({ txnCode }: JournalDetail): boolean => txnCode in CASH || txnCode === 'TIL' || txnCode === 'TIC'

function Notes({ pieces }: { pieces: Pieces }) {
  const say = useT(words)
  const word = useT(common)
  const rows = RUPIAH_NOTES.filter((note) => pieces[note] && pieces[note] !== '0')
  const columns: readonly Column<number>[] = [
    { id: 'note', header: word('denomination.note'), align: 'end', width: '30%', cell: (note) => formatDecimal(String(note), 0) },
    { id: 'pieces', header: word('denomination.count'), align: 'end', cell: (note) => formatDecimal(pieces[note] ?? '0', 0) },
    { id: 'amount', header: `${word('denomination.amount')}, IDR`, align: 'end', cell: (note) => formatMoney(countedAmount({ [note]: pieces[note] ?? '' }), 'IDR') },
  ]
  return (
    <Section title={say('notes')} note={say('notes.note')} flush>
      <LedgerTable tabular caption={say('notes.table')} columns={columns} rows={rows} rowKey={String} rowName={String} />
    </Section>
  )
}

function CashReceiptPanel({ kind, journal, message, active, again }: { kind: CashKind; journal: JournalDetail; message: Message; active: boolean; again: () => void }) {
  const t = useT(posting)
  const say = useT(words)
  const name = useNames()
  const language = useLanguage()
  const toLines = useEntryLines()
  return (
    <Panel id={FORM} code={CODE} title={say(`${kind}.panel.receipt`)} message={message} enter={say(`${kind}.again`)} onEnter={again} confirms={active}>
      <Text row={4} colour="blu">
        {say(`${kind}.panel.done`)}
      </Text>
      <Output row={6} label={t('receipt.reference')} colour="wht">
        {journal.reference}
      </Output>
      <Output row={7} label={t('receipt.posted')}>{formatDateTime(journal.postedAt, language)}</Output>
      <Output row={8} label={t('receipt.businessDate')}>{formatDate(journal.businessDate, language)}</Output>
      <Output row={9} label={t('receipt.channel')}>{name('channel', journal.channel)}</Output>
      <Output row={10} label={say(`${kind}.amount`)} width={18} end>
        {formatMoney(journal.amount, journal.currency)}
      </Output>
      <Output row={11} label={t('receipt.description')}>{remarkOf(journal)}</Output>
      <TerminalEntries row={13} currency={journal.currency} lines={toLines(journal.lines)} />
    </Panel>
  )
}

/** What a closing found, read from its lines: counted into the vault, expected out of the till, the rest to income or expense. */
function closingFacts({ lines }: JournalDetail): { counted: Decimal; expected: Decimal; difference: Decimal } {
  const amountOn = (gl: string) => lines.find((line) => line.gl === gl)?.amount ?? '0.00'
  return { counted: amountOn('1010'), expected: amountOn('1020'), difference: subtract(amountOn('4040'), amountOn('5030')) }
}

function CashReceipt({ journal, notes }: { journal: JournalDetail; notes: CountedNotes | undefined }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const accountNo = journal.lines.find((line) => line.accountNo)?.accountNo
  const closing = journal.txnCode === 'TIC' ? closingFacts(journal) : undefined
  const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, journal.currency)
  return (
    <ReceiptSheet
      journal={journal}
      totalLabel={closing ? false : undefined}
      facts={[
        Boolean(accountNo) && { label: t('account'), value: <><AccountName accountNo={accountNo!} fallback="" />, <Identifier value={accountNo!} /></> },
        remarkOf(journal) !== '' && { label: t('receipt.description'), value: remarkOf(journal) },
        closing && { label: say('expected.short'), value: rp(closing.expected) },
        closing && { label: say('counted'), value: <strong>{rp(closing.counted)}</strong> },
        closing && { label: word('difference'), value: <strong>{rp(closing.difference)}</strong> },
        closing && !isZero(closing.difference) && { label: say('exception'), value: say(notes?.exceptionId ? 'exception.id' : 'exception.open', { id: notes?.exceptionId ?? '' }) },
      ]}
      entries={<JournalEntries title={t('entries.short')} lines={journal.lines} />}
      balancesOf={accountNo ? [accountNo] : []}
    >
      {notes && <Notes pieces={notes.pieces} />}
    </ReceiptSheet>
  )
}

/** The slip of a deposit or a withdrawal in both interfaces, and of an opening or a closing in the web form only. */
export default function ReceiptPage({ params }: PageProps) {
  const reference = params.reference ?? ''
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const { user } = useSession()
  const stores = tillView()
  const { era, compare } = useStore(stores.view)
  const notes = useStore(stores.notes).find((entry) => entry.reference === reference)
  const wide = useMedia(COMPARE)
  const query = useRead('journals/{reference}', { reference })
  const journal = query.data
  const kind = journal && CASH[journal.txnCode]
  const { phase } = useStore(cashDesk(kind ?? 'deposit', user?.userId ?? '').intent)
  const both = kind !== undefined && wide && compare
  const inTerminal = kind !== undefined && era === '5250'
  const again = () => navigate(kind ? `/till/${kind}` : '/till')

  const message: Message = journal?.reversedBy
    ? { text: t('receipt.reversed', { reference: journal.reversedBy }) }
    : { text: t(phase.at === 'DONE' && phase.result.replayed && phase.result.reference === reference ? 'message.replayed' : 'message.posted', { reference }), tone: 'ok' }
  usePageMessage(journal && isShown(journal) ? message : undefined)
  usePrimaryAction({ label: say(kind ? `${kind}.again` : 'till'), run: again })
  // Side by side there is nothing to turn: both receipts are in view and neither has fields.
  useKeys([
    ...(kind ? [{ key: 'F6' as const, label: say('till'), run: () => navigate('/till') }] : []),
    ...(kind && !both ? [{ key: 'F9' as const, label: word(inTerminal ? 'key.eraWeb' : 'key.era5250'), run: () => stores.view.set({ era: inTerminal ? 'web' : '5250', compare }) }] : []),
  ])

  const missing = (
    <Sheet>
      <EmptyState title={t('receipt.missing', { reference })}>{t('receipt.missingBody')}</EmptyState>
    </Sheet>
  )
  return (
    <Page
      title={say('receipt')}
      code={CODE}
      sub={t('receipt.sub')}
      tools={
        <ButtonRow>
          <LinkButton to={`/journal/${reference}`}>{t('receipt.open')}</LinkButton>
          <Button onClick={() => window.print()}>{word('print')}</Button>
        </ButtonRow>
      }
    >
      <Ready query={query} permission="journal:read" missing={missing}>
        {(data) =>
          isShown(data) ? (
            <div className={both ? styles.receipts : styles.single}>
              {(both || !inTerminal) && <CashReceipt journal={data} notes={notes} />}
              {kind && (both || inTerminal) && (
                <div className={styles.terminal}>
                  <CashReceiptPanel kind={kind} journal={data} message={message} active={inTerminal} again={again} />
                </div>
              )}
            </div>
          ) : (
            missing
          )
        }
      </Ready>
    </Page>
  )
}
