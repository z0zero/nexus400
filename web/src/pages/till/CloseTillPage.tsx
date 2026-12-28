import type { PageProps } from '@/app/area'
import { approversFor } from '@/data/catalog'
import type { ApprovalDetail, PayloadOf } from '@/data/contract'
import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { useRoleList } from '@/i18n/useRoleList'
import { usePageMessage } from '@/lib/dock'
import { formatTime } from '@/lib/format'
import { compare, formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { LinkButton } from '@/ui/Button'
import { countedAmount } from '@/ui/DenominationCount'
import { Facts } from '@/ui/Facts'
import { messageOf, problemsOf } from '@/ui/posting/checks'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import type { Policy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { isIdle } from '@/ui/posting/waiting'
import { WorkPage } from '@/ui/posting/WorkPage'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState, Notice, Ready } from '@/ui/States'
import { CountField } from './CountField'
import { closingDesk, keepNotes, useSessions, useWaitingClosing } from './desk'
import { closingLines } from './postings'
import { closingVerdict, COUNT_FIELD, isCounted, type ClosingVerdict, type Till } from './rules'

const FORM = 'till-close'
const CODE = { own: 'NXTIL02', colleague: 'NXTIL03' } as const
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

/** What the count means, in the order a teller asks: does it match, what happens to the rest, who has to agree. */
function useVerdictText(own: boolean, owner: string): (verdict: ClosingVerdict) => { meaning: string; policy: Policy } {
  const say = useT(words)
  const list = useRoleList()
  return ({ difference, size, earlier, limit, needsApproval }) => {
    if (isZero(size)) return { meaning: say('verdict.match'), policy: { needsApproval, text: say('verdict.match.policy') } }
    const roles = list(approversFor('TILL_CLOSE', size))
    const meaning = say(compare(difference, '0.00') < 0 ? 'verdict.short' : 'verdict.over', { amount: rp(size) })
    if (!own) return { meaning, policy: { needsApproval, text: say('verdict.colleague', { name: owner, roles }) } }
    if (needsApproval) return { meaning, policy: { needsApproval, text: isZero(earlier) ? say('verdict.beyond', { limit: rp(limit), roles }) : say('verdict.beyondDay', { limit: rp(limit), earlier: rp(earlier), roles }) } }
    return { meaning, policy: { needsApproval, text: say('verdict.within', { limit: rp(limit) }) } }
  }
}

function CloseTill({ till, sessions, own }: { till: Till; sessions: readonly Till[]; own: boolean }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const name = useNames()
  const { user } = useSession()
  const explain = useVerdictText(own, till.userName)
  const work = useWork({
    desk: closingDesk(`${user?.userId}.${till.tillId}`),
    operation: 'TILL_CLOSE',
    payload: ({ pieces }): PayloadOf<'TILL_CLOSE'> => ({ countedAmount: countedAmount(pieces), ...(own ? {} : { tellerId: till.userId }) }),
    async check({ pieces }, client) {
      // Another device may have moved cash meanwhile. Counting against an old figure would find a difference that is none.
      const now = (await readFresh(client, 'tills', { user: till.userId, size: 100 }))?.items.find(({ tillId }) => tillId === till.tillId)
      return problemsOf([
        [COUNT_FIELD, isCounted(pieces) ? undefined : words.ref('error.close.empty')],
        [COUNT_FIELD, now && now.expectedAmount !== till.expectedAmount ? messageOf(words, 'error.close.moved', { amount: rp(now.expectedAmount) }) : undefined],
      ])
    },
    onPosted: ({ reference, result }, { pieces }) => {
      if (!reference) return navigate('/till')
      keepNotes({ reference, pieces, ...(result?.exceptionId ? { exceptionId: result.exceptionId } : {}) })
      navigate(`/till/receipt/${reference}`)
    },
  })
  const { pieces } = work.draft
  const counted = countedAmount(pieces)
  const started = isCounted(pieces)
  const verdict = closingVerdict({ counted, till, sessions, role: user?.role ?? '', own })
  const { meaning, policy } = explain(verdict)
  const lines = started ? closingLines(till.branch, counted, till.expectedAmount) : []
  const title = own ? say('close.title') : say('close.colleague.title', { name: till.userName })
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={title}
      code={own ? CODE.own : CODE.colleague}
      sub={own ? say('close.sub') : say('close.colleague.sub', { name: till.userName, time: formatTime(till.openedAt) })}
      back={own ? '/till' : '/till/branch'}
      resting={say('close.message')}
      prompt={false}
      reviewLabel={say('close.review')}
      review={{
        title: say('close.review.title'),
        post: say('close.post'),
        policy,
        facts: [
          !own && { label: say('till.owner'), value: till.userName },
          { label: say('expected.short'), value: rp(till.expectedAmount) },
          { label: say('counted'), value: <strong>{rp(counted)}</strong> },
          { label: word('difference'), value: <strong>{rp(verdict.difference)}</strong> },
        ],
        children: <PreviewEntries title={t('entries')} lines={lines} />,
      }}
      aside={
        <>
          <PreviewEntries title={t('entries')} lines={lines} waiting={say('close.waiting')} />
          {started && <PolicyNote policy={policy} note={<strong>{meaning}</strong>} />}
          {own && (
            <EffectBlock>
              <Facts
                layout="pairs"
                items={[
                  { label: say('limit.day', { role: name('role', user?.role ?? '') }), value: rp(verdict.limit) },
                  { label: say('limit.earlier'), value: rp(verdict.earlier) },
                  started && { label: say('limit.now'), value: rp(verdict.size) },
                ]}
              />
            </EffectBlock>
          )}
        </>
      }
    >
      <CountField alone id={`${FORM}-pieces`} label={say('close.count')} pieces={pieces} expected={till.expectedAmount} readOnly={work.readOnly} error={work.errorOf(COUNT_FIELD)} onChange={(next) => work.change({ pieces: next })} />
    </WorkPage>
  )
}

/** A second count would only make a second request, and the first decision closes the till for both. */
function ClosingWaits({ till, own, approval }: { till: Till; own: boolean; approval: ApprovalDetail }) {
  const say = useT(words)
  const { users } = useSession()
  usePageMessage({ text: say('closing.message'), tone: 'wait' })
  return (
    <Page title={own ? say('close.title') : say('close.colleague.title', { name: till.userName })} code={own ? CODE.own : CODE.colleague}>
      <Notice tone="wait" title={say('closing.title')} actions={<LinkButton to={`/approvals/${approval.approvalId}`}>{say('closing.open', { id: approval.approvalId })}</LinkButton>}>
        <p>{say('closing.body', { name: users.find(({ userId }) => userId === approval.maker)?.name ?? approval.maker })}</p>
      </Notice>
    </Page>
  )
}

/** Closes the own till, or with the permission to supervise the till of a colleague who is not there. */
export default function CloseTillPage({ params }: PageProps) {
  const say = useT(words)
  const { user } = useSession()
  const owner = params.tellerId ?? user?.userId ?? ''
  const own = owner === user?.userId
  const query = useSessions(owner)
  const sessions = query.data?.items ?? []
  const open = sessions.find(({ status }) => status === 'OPEN')
  // While a closing is unresolved the till may already be closed. The page has to stay, or the outcome is lost.
  const [last] = sessions.toReversed()
  const { phase } = useStore(closingDesk(`${user?.userId}.${last?.tillId ?? ''}`).intent)
  const waiting = useWaitingClosing(owner)
  const till = open ?? (phase.at === 'SENDING' || phase.at === 'UNKNOWN' ? last : undefined)
  if (open && waiting && isIdle(phase)) return <ClosingWaits till={open} own={own} approval={waiting} />
  if (till) return <CloseTill key={till.tillId} till={till} sessions={sessions} own={own} />
  return (
    <Page title={say('close.title')} code={own ? CODE.own : CODE.colleague}>
      <Sheet>
        <Ready query={query} permission="till:operate">
          {() => (
            <EmptyState title={say('close.none.title')} action={<LinkButton to={own ? '/till' : '/till/branch'}>{say(own ? 'till' : 'branch.title')}</LinkButton>}>
              {say('close.none.body', { name: last?.userName || owner })}
            </EmptyState>
          )}
        </Ready>
      </Sheet>
    </Page>
  )
}
