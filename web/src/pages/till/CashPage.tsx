import { useEffect, useRef } from 'react'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { usePrimaryAction } from '@/lib/dock'
import { openPrompt } from '@/lib/keys'
import { formatMoneyWithSymbol } from '@/lib/money'
import { useStore } from '@/lib/store'
import { COMPARE, useMedia } from '@/lib/useMedia'
import { amountInWords } from '@/lib/words'
import { LinkButton } from '@/ui/Button'
import { Entries } from '@/ui/Entries'
import { Identifier } from '@/ui/Identifier'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { tidyAmount } from '@/ui/MoneyInput'
import { ReviewDialog } from '@/ui/posting/ReviewDialog'
import { useProblemFocus, useWorkKeys, useWorkMessage } from '@/ui/posting/useWorkPage'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Segments } from '@/ui/Tabs'
import { cashDesk, useSessions, type Era } from './desk'
import type { CashKind } from './rules'
import { RECORDS, TERMINAL_FORM, terminalId, TerminalCash } from './TerminalCash'
import { useCash, type CashControls } from './useCash'
import { WEB_FORM, webId, WebCash } from './WebCash'
import styles from './Till.module.css'

const idIn = (era: Era) => (era === 'web' ? webId : terminalId)

function CashReview({ desk }: { desk: CashControls }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const { kind, work, account, amount, counted, lines, policy } = desk
  if (!account || !amount) return null
  return (
    <ReviewDialog
      work={work}
      review={{
        title: say(`${kind}.review.title`),
        post: say(`${kind}.post`),
        policy,
        facts: [
          { label: t(kind === 'deposit' ? 'to' : 'from'), value: <>{account.customerName}, <Identifier value={account.accountNo} /></> },
          { label: say(`${kind}.amount`), value: <strong>{formatMoneyWithSymbol(amount, 'IDR')}</strong> },
          { label: t('words'), value: amountInWords(amount, 'IDR', language) },
          { label: word('denomination.counted'), value: formatMoneyWithSymbol(counted, 'IDR') },
          work.draft.narrative.trim() !== '' && { label: t('receipt.description'), value: work.draft.narrative },
          { label: t('receipt.channel'), value: name('channel', 'TELLER') },
        ],
        children: <Entries title={t('entries')} currency="IDR" lines={lines} />,
      }}
    />
  )
}

function CashForm({ kind }: { kind: CashKind }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const desk = useCash(kind)
  const { work } = desk
  const wide = useMedia(COMPARE)
  const compare = wide && desk.view.compare
  const { era } = desk.view
  const inTerminal = era === '5250'
  const message = useWorkMessage(work, { text: say(`${kind}.message`) })
  useProblemFocus(work, idIn(era), inTerminal)

  const focusField = (target: Era) => document.getElementById(idIn(target)(desk.field ?? 'account'))?.focus()
  const turned = useRef<Era>(undefined)
  const turn = () => {
    const target: Era = inTerminal ? 'web' : '5250'
    turned.current = target
    // The field leaves the page without losing the focus first, so its own tidying never runs.
    work.change({ amount: tidyAmount(work.draft.amount, 'IDR') })
    desk.setEra(target)
    if (compare) focusField(target)
  }
  // After F9 the same field of the other interface has the keyboard, so typing simply continues.
  useEffect(() => {
    if (turned.current !== era) return
    turned.current = undefined
    focusField(era)
  })

  const question = useWorkKeys(work, '/till', [
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(idIn(era)('account'))?.focus() },
    { key: 'F8', label: desk.help.label, run: desk.help.run },
    { key: 'F9', label: word(compare ? 'key.eraOther' : inTerminal ? 'key.eraWeb' : 'key.era5250'), run: turn },
  ])
  usePrimaryAction(
    work.intent.locked
      ? undefined
      : inTerminal && work.reviewing
        ? { label: desk.policy.needsApproval ? t('submit') : say(`${kind}.post`), form: TERMINAL_FORM }
        : { label: say(`${kind}.review`), form: inTerminal ? TERMINAL_FORM : WEB_FORM, busy: work.checking },
  )
  return (
    <Page
      title={say(`${kind}.title`)}
      code={RECORDS[kind][0]}
      sub={say(`${kind}.sub`)}
      tools={
        <Segments
          label={say('view')}
          value={compare ? 'compare' : era}
          options={[{ value: 'web', label: word('key.eraWeb') }, { value: '5250', label: word('key.era5250') }, ...(wide ? [{ value: 'compare' as const, label: say('view.compare') }] : [])]}
          onChange={(next) => {
            desk.setCompare(next === 'compare')
            if (next !== 'compare') desk.setEra(next)
          }}
        />
      }
    >
      <IntentOutcome intent={work.intent} onSettled={work.settle} refused={t('refused')} />
      <div className={compare ? styles.split : styles.single}>
        {(compare || !inTerminal) && <WebCash desk={desk} twinned={compare} />}
        {(compare || inTerminal) && (
          <div className={styles.terminal}>
            <TerminalCash desk={desk} message={message} twinned={compare} />
          </div>
        )}
      </div>
      {work.reviewing && !inTerminal && <CashReview desk={desk} />}
      {question}
    </Page>
  )
}

/** Cash can only move through an open till, so the page says so before anyone types. An open outcome is still shown. */
function CashPage({ kind }: { kind: CashKind }) {
  const say = useT(words)
  const { user } = useSession()
  const sessions = useSessions()
  const { at } = useStore(cashDesk(kind, user?.userId ?? '').intent).phase
  const open = sessions.data?.items.some(({ status }) => status === 'OPEN')
  if (sessions.data && !open && at !== 'SENDING' && at !== 'UNKNOWN') {
    return (
      <Page title={say(`${kind}.title`)} code={RECORDS[kind][0]} sub={say(`${kind}.sub`)}>
        <Sheet>
          <EmptyState title={say('noTill.title')} action={<LinkButton to="/till">{say('noTill.action')}</LinkButton>}>
            {say('noTill.body', { name: user?.name ?? '' })}
          </EmptyState>
        </Sheet>
      </Page>
    )
  }
  if (!sessions.data) {
    return (
      <Page title={say(`${kind}.title`)} code={RECORDS[kind][0]} sub={say(`${kind}.sub`)}>
        <Sheet>
          <Ready query={sessions} permission="till:operate">
            {() => null}
          </Ready>
        </Sheet>
      </Page>
    )
  }
  return <CashForm kind={kind} />
}

export const DepositPage = () => <CashPage kind="deposit" />
export const WithdrawalPage = () => <CashPage kind="withdrawal" />
