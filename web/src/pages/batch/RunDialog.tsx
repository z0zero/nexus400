import { useState } from 'react'
import { useBank } from '@/data/context'
import type { IntentPhase } from '@/data/intent'
import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { useIntent } from '@/data/useIntent'
import { batch } from '@/i18n/batch.id'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { navigate } from '@/lib/router'
import { Button, ButtonRow } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { FieldRow, Select } from '@/ui/Field'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { Notice } from '@/ui/States'
import styles from './Batch.module.css'
import { STEPS, type BatchKind, type StepName } from './cycle'
import { useBatchWords } from './useBatchWords'

const FAIL = 'batch-fail-at'

/** The bank names the owners of the tills that are still open. An operator cannot see tills, so this is where they learn it. */
function OpenTills({ owners }: { owners: string }) {
  const t = useT(batch)
  const { users, actAs } = useSession()
  const known = users.filter(({ userId }) => owners.split(', ').includes(userId))
  return (
    <Notice
      tone="fail"
      title={t('tills.title')}
      takeFocus
      actions={
        actAs &&
        known.map(({ userId, name }) => (
          <Button
            key={userId}
            onClick={() => {
              actAs(userId)
              navigate('/till')
            }}
          >
            {t('tills.open', { name })}
          </Button>
        ))
      }
    >
      <p>{t('tills.body', { owners: known.map(({ name, userId }) => `${name} (${userId})`).join(', ') || owners })}</p>
      <p className="mono">NXB1505</p>
    </Notice>
  )
}

interface RunDialogProps {
  kind: BatchKind
  businessDate: string
  /** The step an unfinished run continues with. */
  resumeAt?: StepName
  onClose: () => void
}

/** Says what the run changes, then sends it. The evidence is the page of the run, complete or stopped. */
export function RunDialog({ kind, businessDate, resumeAt, onClose }: RunDialogProps) {
  const t = useT(batch)
  const word = useT(common)
  const words = useBatchWords()
  const { client, cache } = useBank()
  const intent = useIntent()
  const [failAtStep, setFailAtStep] = useState<StepName | ''>('')
  const remaining = resumeAt ? STEPS[kind].slice(STEPS[kind].indexOf(resumeAt)) : STEPS[kind]
  const text = { kind: words.kindInText(kind), date: words.date(businessDate) }
  const { phase } = intent

  const show = (runId: string) => {
    onClose()
    navigate(`/batch/${runId}`)
  }
  const settle = async (outcome: IntentPhase) => {
    if (outcome.at === 'DONE' && outcome.result.result?.runId) show(outcome.result.result.runId)
    if (outcome.at !== 'FAILED' || outcome.error.symbol !== 'BATCH_STEP_FAILED') return
    // The steps before the failed one are saved, so every page has to read again.
    await cache.refresh()
    const run = (await readFresh(client, 'batch/runs', { size: 4 }))?.items.find((item) => item.kind === kind && item.businessDate === businessDate)
    if (run) show(run.runId)
  }
  const run = async () => settle(await intent.send('BATCH_RUN', { kind, businessDate, ...(failAtStep && { failAtStep }) }))

  const sending = phase.at === 'SENDING'
  const openTills = phase.at === 'REJECTED' && phase.error.symbol === 'TILLS_STILL_OPEN'
  const stopped = phase.at === 'FAILED' && phase.error.symbol === 'BATCH_STEP_FAILED'
  return (
    <Dialog
      title={t(resumeAt ? 'dialog.restart' : 'dialog.title', text)}
      onClose={onClose}
      locked={intent.locked}
      flush
      footer={
        <ButtonRow>
          {phase.at !== 'UNKNOWN' && (
            <Button look="primary" busy={sending} onClick={() => void run()}>
              {t(resumeAt ? 'restart' : 'start', text)}
            </Button>
          )}
          {!intent.locked && <Button onClick={onClose}>{word('cancel')}</Button>}
        </ButtonRow>
      }
    >
      {openTills ? <OpenTills owners={phase.error.detail ?? ''} /> : !stopped && <IntentOutcome intent={intent} onSettled={(outcome) => void settle(outcome)} />}
      <div className={styles.form}>
        <p>{t(`dialog.${kind}`, text)}</p>
        {resumeAt && <p>{t('dialog.resume', { step: words.step(resumeAt) })}</p>}
        {kind === 'EOD' && !resumeAt && <p>{t('dialog.tills')}</p>}
        <FieldRow id={FAIL} label={t('dialog.fail')} hint={t('dialog.fail.hint')}>
          <Select id={FAIL} hinted value={failAtStep} disabled={intent.locked} onChange={(event) => setFailAtStep(event.target.value as StepName | '')}>
            <option value="">{t('dialog.fail.none')}</option>
            {remaining.map((step) => (
              <option key={step} value={step}>
                {t('dialog.fail.step', { step: words.step(step) })}
              </option>
            ))}
          </Select>
        </FieldRow>
      </div>
      <p className="visually-hidden" role="status">
        {sending ? t('dialog.running') : ''}
      </p>
    </Dialog>
  )
}
