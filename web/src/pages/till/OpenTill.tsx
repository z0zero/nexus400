import type { ReactNode } from 'react'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { compare, formatMoneyWithSymbol, isZero } from '@/lib/money'
import { amountInWords } from '@/lib/words'
import { countedAmount } from '@/ui/DenominationCount'
import { problemsOf } from '@/ui/posting/checks'
import { PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { CountField } from './CountField'
import { openingDesk } from './desk'
import { openingLines } from './postings'
import { COUNT_FIELD } from './rules'

const FORM = 'till-open'

/** The first step of a teller's day: count the float that came out of the vault. */
export function OpenTill({ again, tools, before, after }: { again: boolean; tools?: ReactNode; before?: ReactNode; after?: ReactNode }) {
  const t = useT(posting)
  const say = useT(words)
  const name = useNames()
  const language = useLanguage()
  const { user, can } = useSession()
  const branch = user?.branch ?? ''
  // Only the supervisors may see the vault. A teller learns from the bank when it holds too little.
  const vault = useRead('reports/branch-cash', { branch }, { when: can('report:branch') }).data?.rows.find(({ currency }) => currency === 'IDR')?.vault
  const work = useWork({
    desk: openingDesk(user?.userId ?? ''),
    operation: 'TILL_OPEN',
    payload: ({ pieces }) => ({ amount: countedAmount(pieces) }),
    check: async ({ pieces }) => {
      const amount = countedAmount(pieces)
      return problemsOf([[COUNT_FIELD, isZero(amount) ? words.ref('error.float.empty') : vault !== undefined && compare(vault, amount) < 0 ? errorText('VAULT_INSUFFICIENT_CASH') : undefined]])
    },
    onPosted: () => undefined, // the page reads the till again and shows it open
  })
  const counted = countedAmount(work.draft.pieces)
  const amount = isZero(counted) ? undefined : counted
  const policy = usePolicy('TILL_OPEN', amount)
  const lines = amount ? openingLines(branch, amount) : []
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={say('title')}
      code="NXTIL01"
      sub={say('open.sub', { branch: name('branch', branch) })}
      tools={tools}
      before={before}
      after={after}
      back="/"
      resting={say(again ? 'open.messageAgain' : 'open.message')}
      prompt={false}
      reviewLabel={say('open.review')}
      review={
        amount === undefined ? undefined : {
          title: say('open.review.title'),
          post: say('open.post'),
          policy,
          facts: [
            { label: say('open.amount'), value: <strong>{formatMoneyWithSymbol(amount, 'IDR')}</strong> },
            { label: t('words'), value: amountInWords(amount, 'IDR', language) },
            { label: say('till.owner'), value: user?.name },
            { label: say('till.branch'), value: `${name('branch', branch)} ${branch}` },
          ],
          children: <PreviewEntries title={t('entries')} lines={lines} />,
        }
      }
      aside={
        <>
          <PreviewEntries title={t('entries')} lines={lines} waiting={say('open.waiting')} />
          {(amount || vault !== undefined || policy.blocked) && <PolicyNote policy={policy} note={vault !== undefined && say('open.vault', { amount: formatMoneyWithSymbol(vault, 'IDR') })} />}
        </>
      }
    >
      <CountField alone id={`${FORM}-pieces`} label={say('open.count')} pieces={work.draft.pieces} readOnly={work.readOnly} error={work.errorOf(COUNT_FIELD)} onChange={(pieces) => work.change({ pieces })} />
    </WorkPage>
  )
}
