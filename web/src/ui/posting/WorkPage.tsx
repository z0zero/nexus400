import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { usePrimaryAction, type Message } from '@/lib/dock'
import { openPrompt, type KeyAction } from '@/lib/keys'
import { cx } from '../cx'
import { ErrorSummary } from '../ErrorSummary'
import { FormGrid } from '../Field'
import { IntentOutcome } from '../IntentOutcome'
import { Page } from '../Sheet'
import { ReviewDialog, type Review } from './ReviewDialog'
import type { Policy } from './usePolicy'
import type { Work } from './useWork'
import { useProblemFocus, useWorkKeys, useWorkMessage } from './useWorkPage'
import styles from './Posting.module.css'

interface WorkFormProps<Draft> {
  /** Id of the form. The controls inside are named `${id}-${field}`. */
  id: string
  work: Work<Draft>
  aside?: ReactNode
  children: ReactNode
}

/** The form with its problems, and beside it what will happen. */
export function WorkForm<Draft>({ id, work, aside, children }: WorkFormProps<Draft>) {
  const word = useT(common)
  return (
    <div className={styles.work}>
      <form
        id={id}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void work.review()
        }}
      >
        <ErrorSummary attempt={work.attempt} errors={work.problems.map(({ field, text }) => ({ field: `${id}-${field}`, text }))} />
        <FormGrid>{children}</FormGrid>
        {/* The visible button sits in the key bar. This one keeps Enter working where that bar is hidden. */}
        <button type="submit" className="visually-hidden" tabIndex={-1} aria-hidden="true">
          {word('key.enter')}
        </button>
      </form>
      {aside && <div className={styles.aside}>{aside}</div>}
    </div>
  )
}

/** Says who has to agree before this posts. */
export const PolicyNote = ({ policy }: { policy: Policy }) => <p className={cx(styles.note, policy.needsApproval && styles.waits)}>{policy.text}</p>

interface WorkPageProps<Draft> extends WorkFormProps<Draft> {
  title: string
  code: string
  sub: ReactNode
  tools?: ReactNode
  /** Word on the button that opens the review, for example 'Review payment'. */
  reviewLabel: string
  review: Review | undefined
  /** Where F12 leads when this tab has no earlier page. */
  back: string
  resting?: Message
  keys?: readonly KeyAction[]
  /** More of the page above and below the form, such as earlier work of the day. */
  before?: ReactNode
  after?: ReactNode
}

/** A whole page for one command: form, consequences, review, outcome, keys and message. */
export function WorkPage<Draft>({ title, code, sub, tools, reviewLabel, review, back, resting, keys = [], before, after, ...form }: WorkPageProps<Draft>) {
  const t = useT(posting)
  const word = useT(common)
  const { id, work } = form
  useWorkMessage(work, resting)
  useProblemFocus(work, (field) => `${id}-${field}`)
  const question = useWorkKeys(work, back, [{ key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.querySelector<HTMLElement>(`#${id} input, #${id} select`)?.focus() }, ...keys])
  usePrimaryAction(work.intent.locked ? undefined : { label: reviewLabel, form: id, busy: work.checking })
  return (
    <Page title={title} code={code} sub={sub} tools={tools}>
      <IntentOutcome intent={work.intent} onSettled={work.settle} refused={t('refused')} />
      <div className={styles.before}>{before}</div>
      <WorkForm {...form} />
      {after}
      {work.reviewing && review && <ReviewDialog work={work} review={review} />}
      {question}
    </Page>
  )
}
