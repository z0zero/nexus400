import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { Button, ButtonRow } from '../Button'
import { Dialog } from '../Dialog'
import { Facts, type Fact } from '../Facts'
import { PolicyNote } from './EffectBlock'
import type { Policy } from './usePolicy'
import type { Work } from './useWork'
import styles from './Posting.module.css'

export interface Review {
  title: string
  facts: readonly (Fact | false | undefined)[]
  /** Word on the button that posts at once, for example 'Post deposit'. */
  post: string
  policy: Policy
  /** The entries, or whatever else shows the result. */
  children?: ReactNode
  /** What else to know, above the sentence about approval. */
  note?: ReactNode
  size?: 'normal' | 'wide'
}

/** Last look before money moves. Focus starts on the heading, so a second Enter cannot post by accident. */
export function ReviewDialog<Draft>({ work, review }: { work: Work<Draft>; review: Review }) {
  const t = useT(posting)
  const { sending } = work
  const { title, facts, post, policy, children, note, size } = review
  return (
    <Dialog
      title={title}
      size={size}
      onClose={work.backToDraft}
      locked={sending}
      flush
      footer={
        <ButtonRow>
          <Button look="primary" busy={sending} onClick={() => void work.post()}>
            {policy.needsApproval ? t('submit') : post}
          </Button>
          <Button aria-disabled={sending || undefined} onClick={() => !sending && work.backToDraft()}>
            {t('change')}
          </Button>
        </ButtonRow>
      }
    >
      <div className={styles.facts}>
        <Facts layout="pairs" items={facts} />
      </div>
      <div className={styles.result}>{children}</div>
      <div className={styles.lastWord} role="status">
        {sending ? <p>{t('message.sending')}</p> : <PolicyNote policy={policy} note={note} />}
      </div>
    </Dialog>
  )
}
