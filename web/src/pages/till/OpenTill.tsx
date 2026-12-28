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
import { cx } from '@/ui/cx'
import { countedAmount, DenominationCount } from '@/ui/DenominationCount'
import { Entries } from '@/ui/Entries'
import { errorId } from '@/ui/Field'
import { problemsOf } from '@/ui/posting/checks'
import { useEntries } from '@/ui/posting/useEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { PolicyNote, WorkPage } from '@/ui/posting/WorkPage'
import { EMPTY_COUNT, openingDesk } from './desk'
import { openingLines } from './postings'
import { COUNT_FIELD } from './rules'
import styles from './Till.module.css'

const FORM = 'till-open'

/** The first step of a teller's day: count the float that came out of the vault. */
export function OpenTill({ again, tools, before, after }: { again: boolean; tools?: ReactNode; before?: ReactNode; after?: ReactNode }) {
  const t = useT(posting)
  const say = useT(words)
  const name = useNames()
  const language = useLanguage()
  const toEntries = useEntries()
  const { user, can } = useSession()
  const branch = user?.branch ?? ''
  // Only the supervisors may see the vault. A teller learns from the bank when it holds too little.
  const vault = useRead('reports/branch-cash', { branch }, { when: can('report:branch') }).data?.rows.find(({ currency }) => currency === 'IDR')?.vault
  const work = useWork({
    desk: openingDesk(user?.userId ?? ''),
    empty: EMPTY_COUNT,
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
  const lines = amount ? toEntries(openingLines(branch, amount)) : []
  const error = work.errorOf(COUNT_FIELD)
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
      resting={{ text: say(again ? 'open.messageAgain' : 'open.message') }}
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
          children: <Entries title={t('entries')} currency="IDR" lines={lines} />,
        }
      }
      aside={
        <>
          <Entries title={t('entries')} currency="IDR" lines={lines} waiting={say('open.waiting')} />
          {amount && <PolicyNote policy={policy} />}
          {vault !== undefined && <p className={styles.note}>{say('open.vault', { amount: formatMoneyWithSymbol(vault, 'IDR') })}</p>}
        </>
      }
    >
      <fieldset className={cx(styles.count, styles.countOnly)}>
        <legend className={styles.countHead}>{say('open.count')}</legend>
        <DenominationCount id={`${FORM}-pieces`} pieces={work.draft.pieces} readOnly={work.readOnly} invalid={error !== undefined} onChange={(pieces) => work.change({ pieces })} />
        {error && (
          <p className={styles.countError} id={errorId(`${FORM}-pieces`)}>
            {error}
          </p>
        )}
      </fieldset>
    </WorkPage>
  )
}
