import type { ReactNode } from 'react'
import type { JournalDetail } from '@/data/contract'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate, formatDateTime } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { amountInWords } from '@/lib/words'
import { Facts, type Fact } from '../Facts'
import { ProvenanceTag } from '../ProvenanceTag'
import { Section, Sheet } from '../Sheet'
import { StatusWord } from '../StatusWord'
import styles from './Posting.module.css'

interface ReceiptSheetProps {
  journal: JournalDetail
  /** What the receipt is about: parties, reference at the biller, purpose. The common facts follow them. */
  facts: readonly (Fact | false | undefined)[]
  /** Name of the journal amount when it covers more than one thing, such as a payment with its fee. False leaves it out. */
  totalLabel?: string | false
  /** The posted lines. The page brings them, because a reversal shows them differently. */
  entries: ReactNode
  /** Accounts whose balance belongs on this receipt. The balance of another customer never does. */
  balancesOf: readonly string[]
  children?: ReactNode
}

/** Built from the stored journal, not from what was typed, so it reads the same tomorrow. */
export function ReceiptSheet({ journal, facts, totalLabel, entries, balancesOf, children }: ReceiptSheetProps) {
  const t = useT(posting)
  const name = useNames()
  const language = useLanguage()
  const { mode, users } = useSession()
  const person = (userId: string) => users.find((user) => user.userId === userId)?.name ?? userId
  const { reference, amount, currency, checker, reversedBy, lines } = journal
  // An account can have several lines, for example amount and fee. The last one carries the final balance.
  const balances = balancesOf.flatMap((accountNo) => lines.filter((line) => line.accountNo === accountNo && line.balanceAfter !== null).slice(-1))
  return (
    <Sheet>
      <Section title={t('receipt.reference')} note={<StatusWord code={journal.status} />} actions={<ProvenanceTag mode={mode ?? 'PENDING'} />}>
        <p className={styles.reference}>{reference}</p>
        {reversedBy && <p>{t('receipt.reversed', { reference: reversedBy })}</p>}
      </Section>
      <Section title={name('txn', journal.txnCode)}>
        <Facts
          layout="pairs"
          items={[
            ...facts,
            totalLabel !== false && { label: totalLabel ?? t('amount'), value: <strong>{formatMoneyWithSymbol(amount, currency)}</strong> },
            totalLabel !== false && { label: t('words'), value: amountInWords(amount, currency, language) },
            { label: t('receipt.posted'), value: formatDateTime(journal.postedAt, language) },
            { label: t('receipt.businessDate'), value: formatDate(journal.businessDate, language) },
            { label: t('receipt.channel'), value: name('channel', journal.channel) },
            { label: t('receipt.maker'), value: person(journal.maker) },
            checker !== null && { label: t('receipt.checker'), value: person(checker) },
          ]}
        />
      </Section>
      {children}
      <Section title={t('entries.short')} flush>
        {entries}
      </Section>
      {balances.length > 0 && (
        <Section title={t('receipt.balances')} note={t('receipt.balancesNote')}>
          <Facts layout="pairs" items={balances.map((line) => ({ label: formatAccountNo(line.accountNo ?? ''), value: <strong data-balance={line.accountNo}>{formatMoneyWithSymbol(line.balanceAfter ?? '0.00', line.currency)}</strong> }))} />
        </Section>
      )}
    </Sheet>
  )
}
