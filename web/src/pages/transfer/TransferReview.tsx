import { useLanguage, useT } from '@/i18n/core'
import { transfer } from '@/i18n/transfer.id'
import { useNames } from '@/i18n/useNames'
import { formatMoneyWithSymbol } from '@/lib/money'
import { amountInWords } from '@/lib/words'
import { Button, ButtonRow } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import type { TransferControls } from './useTransfer'
import styles from './Transfer.module.css'

/** Last look before money moves. Focus starts on the heading, so a second Enter cannot post by accident. */
export function TransferReview({ desk }: { desk: TransferControls }) {
  const t = useT(transfer)
  const name = useNames()
  const language = useLanguage()
  const { from, to, amount, currency, draft, needsApproval } = desk
  const sending = desk.intent.phase.at === 'SENDING'
  if (!from || !to || !amount) return null
  return (
    <Dialog
      title={t('review.title')}
      onClose={desk.backToDraft}
      locked={sending}
      flush
      footer={
        <ButtonRow>
          <Button look="primary" busy={sending} onClick={() => void desk.post()}>
            {t(needsApproval ? 'submit' : 'post')}
          </Button>
          <Button aria-disabled={sending || undefined} onClick={() => !sending && desk.backToDraft()}>
            {t('change')}
          </Button>
        </ButtonRow>
      }
    >
      <div className={styles.reviewFacts}>
        <Facts
          layout="pairs"
          items={[
            { label: t('from'), value: <>{from.customerName}, <Identifier value={from.accountNo} /></> },
            { label: t('to'), value: <>{to.customerName}, <Identifier value={to.accountNo} /></> },
            { label: t('receipt.amount'), value: <strong>{formatMoneyWithSymbol(amount, currency)}</strong> },
            { label: t('receipt.words'), value: amountInWords(amount, currency, language) },
            draft.narrative.trim() !== '' && { label: t('narrative'), value: draft.narrative },
            { label: t('channel'), value: name('channel', 'TELLER') },
            { label: t('fee'), value: formatMoneyWithSymbol(desk.fee, currency) },
          ]}
        />
      </div>
      <Entries title={t('entries')} currency={currency} lines={desk.lines} />
      <p className={styles.reviewNote} role="status">
        {sending ? t('message.sending') : needsApproval ? t('overAuthority', { limit: formatMoneyWithSymbol(desk.authority, currency) }) : t('review.note')}
      </p>
    </Dialog>
  )
}
