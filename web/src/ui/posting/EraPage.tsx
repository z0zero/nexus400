import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { usePrimaryAction, type Message } from '@/lib/dock'
import { openPrompt, useKeys, type KeyAction } from '@/lib/keys'
import { COMPARE, useMedia } from '@/lib/useMedia'
import { cx } from '../cx'
import { ErrorSummary } from '../ErrorSummary'
import { IntentOutcome } from '../IntentOutcome'
import { Page } from '../Sheet'
import { Segments } from '../Tabs'
import { fieldIdOf, formOf, type Era, type Eras } from './eras'
import styles from './Eras.module.css'
import { ReviewDialog, type Review } from './ReviewDialog'
import type { Work } from './useWork'
import { useProblemFocus, useWorkKeys, useWorkMessage } from './useWorkPage'
import { EnterButton } from './WorkPage'

interface EraPageProps<Draft> {
  title: string
  code: string
  sub: string
  back: string
  work: Work<Draft>
  eras: Eras
  /** Field that takes the keyboard while none is in use. */
  first: keyof Draft & string
  /** Groups the amount before F9, because the field leaves the page without losing the focus first. */
  tidy: () => void
  resting?: string | Message
  reviewLabel: string
  review: Review | undefined
  keys?: readonly KeyAction[]
  web: (twinned: boolean) => ReactNode
  terminal: (twinned: boolean, message: Message) => ReactNode
}

/** A page for one command with two interfaces on one draft, one set of checks and one request key. */
export function EraPage<Draft>({ title, code, sub, back, work, eras, first, tidy, resting, reviewLabel, review, keys = [], web, terminal }: EraPageProps<Draft>) {
  const t = useT(posting)
  const word = useT(common)
  const wide = useMedia(COMPARE)
  const compare = wide && eras.compare
  const { era } = eras
  const inTerminal = era === '5250'
  const message = useWorkMessage(work, resting)
  useProblemFocus(work, (field) => fieldIdOf(eras, era, field), inTerminal)

  const focusField = (target: Era) => document.getElementById(fieldIdOf(eras, target, eras.field ?? first))?.focus()
  const turned = useRef<Era>(undefined)
  const turn = () => {
    const target: Era = inTerminal ? 'web' : '5250'
    turned.current = target
    tidy()
    eras.setEra(target)
    if (compare) focusField(target)
  }
  // After F9 the same field of the other interface has the keyboard, so typing simply continues.
  useEffect(() => {
    if (turned.current !== era) return
    turned.current = undefined
    focusField(era)
  })

  const question = useWorkKeys(work, back, [
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(fieldIdOf(eras, era, first))?.focus() },
    ...keys,
    { key: 'F9', label: word(compare ? 'key.eraOther' : inTerminal ? 'key.eraWeb' : 'key.era5250'), run: turn },
  ])
  usePrimaryAction(
    work.intent.locked
      ? undefined
      : inTerminal && work.reviewing && review
        ? { label: review.policy.needsApproval ? t('submit') : review.post, form: formOf(eras, era) }
        : { label: reviewLabel, form: formOf(eras, era), busy: work.checking },
  )
  return (
    <Page
      title={title}
      code={code}
      sub={sub}
      tools={
        <Segments
          label={t('view')}
          value={compare ? 'compare' : era}
          options={[{ value: 'web', label: word('key.eraWeb') }, { value: '5250', label: word('key.era5250') }, ...(wide ? [{ value: 'compare' as const, label: t('view.compare') }] : [])]}
          onChange={(next) => {
            eras.setCompare(next === 'compare')
            if (next !== 'compare') eras.setEra(next)
          }}
        />
      }
    >
      <IntentOutcome intent={work.intent} onSettled={work.settle} refused={t('refused')} />
      <div className={cx(styles.eras, compare && styles.split)}>
        {(compare || !inTerminal) && web(compare)}
        {(compare || inTerminal) && <div className={styles.terminal}>{terminal(compare, message)}</div>}
      </div>
      {work.reviewing && !inTerminal && review && <ReviewDialog work={work} review={review} />}
      {question}
    </Page>
  )
}

interface WebSideProps<Draft> {
  work: Work<Draft>
  eras: Eras
  effect: ReactNode
  children: ReactNode
}

/** The web form of such a page, with what will happen beside it, or below it where both interfaces share the width. */
export function WebSide<Draft>({ work, eras, effect, children }: WebSideProps<Draft>) {
  return (
    <div className={styles.web}>
      <form
        id={formOf(eras, 'web')}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void work.review()
        }}
      >
        {eras.era === 'web' && <ErrorSummary attempt={work.attempt} errors={work.problems.map(({ field, text }) => ({ field: fieldIdOf(eras, 'web', field), text }))} />}
        {children}
        <EnterButton />
      </form>
      <div className={styles.effect}>{effect}</div>
    </div>
  )
}

interface EraReceiptProps {
  eras: Eras
  paper: ReactNode
  /** Active while the 5250 screen has the keyboard. */
  terminal: (active: boolean) => ReactNode
}

/** A receipt on paper and on the 5250 screen: one of them, or both where there is room. Both are in view then, so there is nothing to turn. */
export function EraReceipt({ eras, paper, terminal }: EraReceiptProps) {
  const word = useT(common)
  const both = useMedia(COMPARE) && eras.compare
  const inTerminal = eras.era === '5250'
  useKeys(both ? [] : [{ key: 'F9', label: word(inTerminal ? 'key.eraWeb' : 'key.era5250'), run: () => eras.setEra(inTerminal ? 'web' : '5250') }])
  return (
    <div className={cx(styles.eras, both && styles.receipts)}>
      {(both || !inTerminal) && paper}
      {(both || inTerminal) && <div className={styles.terminal}>{terminal(inTerminal)}</div>}
    </div>
  )
}
