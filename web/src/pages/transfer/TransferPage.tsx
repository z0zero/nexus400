import { useLanguage, useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { transfer } from '@/i18n/transfer.id'
import { useNames } from '@/i18n/useNames'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { amountInWords } from '@/lib/words'
import { Identifier } from '@/ui/Identifier'
import { EraPage } from '@/ui/posting/EraPage'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import type { Review } from '@/ui/posting/ReviewDialog'
import { TerminalTransfer } from './TerminalTransfer'
import { useTransfer } from './useTransfer'
import { WebTransfer } from './WebTransfer'

export default function TransferPage() {
  const t = useT(transfer)
  const p = useT(posting)
  const name = useNames()
  const language = useLanguage()
  const desk = useTransfer()
  const { work, eras, from, to, amount, currency, fee, lines, policy } = desk
  const { narrative } = work.draft
  const review: Review | undefined = !from || !to || !amount ? undefined : {
      title: t('review.title'),
      post: t('post'),
      policy,
      facts: [
        { label: p('from'), value: <>{from.customerName}, <Identifier value={from.accountNo} /></> },
        { label: p('to'), value: <>{to.customerName}, <Identifier value={to.accountNo} /></> },
        { label: p('amount'), value: <strong>{formatMoneyWithSymbol(amount, currency)}</strong> },
        { label: p('words'), value: amountInWords(amount, currency, language) },
        narrative.trim() !== '' && { label: p('receipt.description'), value: narrative },
        { label: p('receipt.channel'), value: name('channel', eras.channel) },
        { label: p('fee'), value: isZero(fee) ? p('fee.none') : formatMoneyWithSymbol(fee, currency) },
      ],
      children: <PreviewEntries title={p('entries')} lines={lines} />,
    }
  return (
    <EraPage
      title={t('title')}
      code="NXTRF01"
      sub={t('sub')}
      back="/"
      work={work}
      eras={eras}
      first="from"
      tidy={desk.tidy}
      reviewLabel={t('review')}
      review={review}
      web={(twinned) => <WebTransfer desk={desk} twinned={twinned} />}
      terminal={(twinned, message) => <TerminalTransfer desk={desk} message={message} twinned={twinned} />}
    />
  )
}
