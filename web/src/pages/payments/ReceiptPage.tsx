import type { PageProps } from '@/app/area'
import type { JournalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { formatMoneyWithSymbol, isZero, subtract, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { JournalEntries } from '@/pages/journal/lines'
import { AccountName } from '@/ui/AccountName'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import type { Fact } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { ReceiptSheet } from '@/ui/posting/ReceiptSheet'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { paymentDesk } from './desks'

const AGAIN: Readonly<Record<string, { path: string; operation: 'VA_PAYMENT' | 'BILL_PAYMENT' | 'QRIS_PAYMENT' | 'PAYROLL_BATCH'; permission: string }>> = {
  VAP: { path: '/payments/virtual-account', operation: 'VA_PAYMENT', permission: 'payment:post' },
  BIL: { path: '/payments/bill', operation: 'BILL_PAYMENT', permission: 'payment:post' },
  QRP: { path: '/payments/qris', operation: 'QRIS_PAYMENT', permission: 'payment:post' },
  PAY: { path: '/payments/payroll', operation: 'PAYROLL_BATCH', permission: 'payroll:post' },
}

/** Total debited from the payer, and the part of it that is the fee. */
function sumsOf({ amount, lines }: JournalDetail): { paid: Decimal; fee: Decimal } {
  const fee = lines.find(({ gl, drCr }) => gl === '4010' && drCr === 'C')?.amount ?? '0.00'
  return { paid: subtract(amount, fee), fee }
}

/** Names of billers and merchants stand in their registers. The journal keeps the code and the reference in its description. */
function useAbout(): (journal: JournalDetail) => readonly (Fact | false)[] {
  const t = useT(words)
  const billers = useRead('payments/billers', { size: 200 }).data?.items ?? []
  const merchants = useRead('payments/merchants', { size: 200 }).data?.items ?? []
  return ({ txnCode, narrative, lines }) => {
    const text = narrative ?? ''
    if (txnCode === 'VAP') {
      // The simulation adds the name of the virtual account, the server writes its number only.
      const [, vaNo = '', name = ''] = /^(?:Virtual account|Payment to) (\d+) ?(.*)$/.exec(text) ?? []
      const to = lines.find(({ accountNo, drCr }) => accountNo !== null && drCr === 'C')?.accountNo
      return [{ label: t('virtual'), value: <>{name} <span className="mono">{vaNo}</span></> }, Boolean(to) && { label: t('receiver'), value: <><AccountName accountNo={to!} fallback="" /> <Identifier value={to!} /></> }]
    }
    if (txnCode === 'BIL') {
      const [code = '', ...reference] = text.split(/,? /)
      return [{ label: t('biller'), value: billers.find(({ billerCode }) => billerCode === code)?.name ?? code }, { label: t('reference'), value: <span className="mono">{reference.join(' ')}</span> }]
    }
    if (txnCode === 'QRP') {
      const merchant = merchants.find(({ merchantId }) => text.includes(merchantId))
      return [{ label: t('merchant'), value: merchant ? `${merchant.name}, ${merchant.city}` : text }]
    }
    return [
      { label: t('payroll.batch'), value: text.replace(/^Payroll /, '') },
      { label: t('payroll.lines'), value: lines.filter(({ accountNo, drCr }) => accountNo !== null && drCr === 'C').length },
    ]
  }
}

/** The slip for the payer of a payment that is final at once. An external transfer has its order page instead. */
export default function ReceiptPage({ params }: PageProps) {
  const reference = params.reference ?? ''
  const t = useT(words)
  const p = useT(posting)
  const word = useT(common)
  const { can, user } = useSession()
  const about = useAbout()
  const query = useRead('journals/{reference}', { reference })
  const journal = query.data
  const again = journal && AGAIN[journal.txnCode]
  const sent = again && again.operation !== 'PAYROLL_BATCH' ? again.operation : 'VA_PAYMENT' // a payroll never posts at once
  const { phase } = useStore(paymentDesk(sent, user?.userId ?? '').intent)
  const replayed = phase.at === 'DONE' && phase.result.replayed && phase.result.reference === reference
  const message: Message = journal?.reversedBy ? { text: p('receipt.reversed', { reference: journal.reversedBy }) } : { text: p(replayed ? 'message.replayed' : 'message.posted', { reference }), tone: 'ok' }
  usePageMessage(again ? message : undefined)
  const overview = { label: t('title'), run: () => navigate('/payments') }
  const pays = again && can(again.permission) ? { label: t(`${again.operation}.again`), run: () => navigate(again.path) } : undefined
  usePrimaryAction(pays ?? overview)
  useKeys(pays ? [{ key: 'F6', ...overview }] : [])
  const missing = (
    <Sheet>
      <EmptyState title={p('receipt.missing', { reference })}>{p('receipt.missingBody')}</EmptyState>
    </Sheet>
  )
  return (
    <Page
      title={t('receipt.title')}
      code="NXPAY12"
      sub={p('receipt.sub')}
      tools={
        <ButtonRow>
          <LinkButton to={`/journal/${reference}`}>{p('receipt.open')}</LinkButton>
          <Button onClick={() => window.print()}>{word('print')}</Button>
        </ButtonRow>
      }
    >
      <Ready query={query} permission="journal:read" missing={missing}>
        {(data) => {
          const payer = data.lines.find(({ accountNo, drCr }) => accountNo !== null && drCr === 'D')?.accountNo
          const { paid, fee } = sumsOf(data)
          if (!(data.txnCode in AGAIN)) return missing
          return (
            <ReceiptSheet
              journal={data}
              totalLabel={isZero(fee) ? undefined : t('total')}
              facts={[
                Boolean(payer) && { label: p('from'), value: <><AccountName accountNo={payer!} fallback="" /> <Identifier value={payer!} /></> },
                ...about(data),
                !isZero(fee) && { label: p('amount'), value: formatMoneyWithSymbol(paid, data.currency) },
                { label: p('fee'), value: isZero(fee) ? p('fee.none') : formatMoneyWithSymbol(fee, data.currency) },
              ]}
              entries={<JournalEntries title={p('entries.short')} lines={data.lines} />}
              balancesOf={payer ? [payer] : []}
            />
          )
        }}
      </Ready>
    </Page>
  )
}
