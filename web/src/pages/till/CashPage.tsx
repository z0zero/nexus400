import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { formatMoneyWithSymbol } from '@/lib/money'
import { useStore } from '@/lib/store'
import { amountInWords } from '@/lib/words'
import { LinkButton } from '@/ui/Button'
import { Identifier } from '@/ui/Identifier'
import { EraPage } from '@/ui/posting/EraPage'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import type { Review } from '@/ui/posting/ReviewDialog'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { cashDesk, useSessions, useWaitingClosing } from './desk'
import type { CashKind } from './rules'
import { RECORDS, TerminalCash } from './TerminalCash'
import { useCash } from './useCash'
import { WebCash } from './WebCash'

function CashForm({ kind }: { kind: CashKind }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const desk = useCash(kind)
  const closing = useWaitingClosing(useSession().user?.userId ?? '')
  const { work, eras, account, amount, counted, lines, policy, help } = desk
  const review: Review | undefined = !account || !amount ? undefined : {
      title: say(`${kind}.review.title`),
      post: say(`${kind}.post`),
      policy,
      facts: [
        { label: t(kind === 'deposit' ? 'to' : 'from'), value: <>{account.customerName}, <Identifier value={account.accountNo} /></> },
        { label: say(`${kind}.amount`), value: <strong>{formatMoneyWithSymbol(amount, 'IDR')}</strong> },
        { label: t('words'), value: amountInWords(amount, 'IDR', language) },
        { label: word('denomination.counted'), value: formatMoneyWithSymbol(counted, 'IDR') },
        work.draft.narrative.trim() !== '' && { label: t('receipt.description'), value: work.draft.narrative },
        { label: t('receipt.channel'), value: name('channel', eras.channel) },
      ],
      children: <PreviewEntries title={t('entries')} lines={lines} />,
    }
  return (
    <EraPage
      title={say(`${kind}.title`)}
      code={RECORDS[kind][0]}
      sub={say(`${kind}.sub`)}
      back="/till"
      work={work}
      eras={eras}
      first="account"
      tidy={desk.tidy}
      resting={closing ? { text: say('closing.message'), tone: 'wait' } : say(`${kind}.message`)}
      reviewLabel={say(`${kind}.review`)}
      review={review}
      keys={[{ key: 'F8', label: help.label, run: help.run }]}
      web={(twinned) => <WebCash desk={desk} twinned={twinned} />}
      terminal={(twinned, message) => <TerminalCash desk={desk} message={message} twinned={twinned} />}
    />
  )
}

function NoTill() {
  const say = useT(words)
  const { user } = useSession()
  usePageMessage({ text: say('noTill.title'), tone: 'wait' })
  return (
    <EmptyState title={say('noTill.title')} action={<LinkButton to="/till">{say('noTill.action')}</LinkButton>}>
      {say('noTill.body', { name: user?.name ?? '' })}
    </EmptyState>
  )
}

/** Cash can only move through an open till, so the page says so before anyone types. An open outcome is still shown. */
function CashPage({ kind }: { kind: CashKind }) {
  const say = useT(words)
  const { user } = useSession()
  const sessions = useSessions()
  const { at } = useStore(cashDesk(kind, user?.userId ?? '').intent).phase
  const open = sessions.data?.items.some(({ status }) => status === 'OPEN')
  if (sessions.data && (open || at === 'SENDING' || at === 'UNKNOWN')) return <CashForm kind={kind} />
  return (
    <Page title={say(`${kind}.title`)} code={RECORDS[kind][0]} sub={say(`${kind}.sub`)}>
      <Sheet>
        <Ready query={sessions} permission="till:operate">
          {() => <NoTill />}
        </Ready>
      </Sheet>
    </Page>
  )
}

export const DepositPage = () => <CashPage kind="deposit" />
export const WithdrawalPage = () => <CashPage kind="withdrawal" />
