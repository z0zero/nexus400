import { useState } from 'react'
import { useBank } from '@/data/context'
import type { IntentPhase } from '@/data/intent'
import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { useRecordIntent } from '@/data/useIntent'
import { batch } from '@/i18n/batch.id'
import { useT } from '@/i18n/core'
import { navigate } from '@/lib/router'
import { Button } from '@/ui/Button'
import { FieldRow, Select } from '@/ui/Field'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { Notice } from '@/ui/States'
import { STEPS, type BatchKind, type StepName } from './cycle'
import { useBatchWords } from './useBatchWords'

const FAIL = 'batch-fail-at'

/** An operator cannot see tills. The simulation names the owners of the open ones, the server only says how many there are. */
function OpenTills({ detail }: { detail: string }) {
  const t = useT(batch)
  const { users, actAs } = useSession()
  const count = /\b\d+\b/.exec(detail)?.[0]
  const owners: readonly string[] = detail.match(/\b[A-Z][A-Z0-9]+\b/g) ?? []
  const known = users.filter(({ userId }) => owners.includes(userId))
  const called = (owner: string) => {
    const user = known.find(({ userId }) => userId === owner)
    return user ? `${user.name} (${owner})` : owner
  }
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
      <p>{owners.length > 0 ? t('tills.body', { owners: owners.map(called).join(', ') }) : t('tills.count', { count: Number(count ?? 1) })}</p>
      <p className="mono">NXB1505</p>
    </Notice>
  )
}

export interface RunDialogProps {
  kind: BatchKind
  businessDate: string
  /** The step an unfinished run continues with. */
  resumeAt?: StepName
  onClose: () => void
}

/** Says what the run changes, then sends it. The evidence is the page of the run, complete or stopped. */
export function RunDialog({ kind, businessDate, resumeAt, onClose }: RunDialogProps) {
  const t = useT(batch)
  const words = useBatchWords()
  const { client, cache } = useBank()
  const intent = useRecordIntent('BATCH_RUN', `${kind}.${businessDate}`)
  const [failAtStep, setFailAtStep] = useState<StepName | ''>('')
  const remaining = resumeAt ? STEPS[kind].slice(STEPS[kind].indexOf(resumeAt)) : STEPS[kind]
  const text = { kind: words.kindInText(kind), date: words.date(businessDate) }

  const show = (runId: string | undefined) => runId && navigate(`/batch/${runId}`)
  const { phase } = intent
  const openTills = phase.at === 'REJECTED' && phase.error.symbol === 'TILLS_STILL_OPEN'
  const stopped = phase.at === 'FAILED' && phase.error.symbol === 'BATCH_STEP_FAILED'
  /** A run that stopped has saved the steps before the failed one, so every page reads again and the run opens. */
  const follow = async (answer: IntentPhase) => {
    if (answer.at !== 'FAILED' || answer.error.symbol !== 'BATCH_STEP_FAILED') return
    await cache.refresh()
    const run = (await readFresh(client, 'batch/runs', { size: 4 }))?.items.find((item) => item.kind === kind && item.businessDate === businessDate)
    if (!run) return
    onClose()
    show(run.runId)
  }
  return (
    <CommandDialog
      title={t(resumeAt ? 'dialog.restart' : 'dialog.title', text)}
      operation="BATCH_RUN"
      intent={intent}
      submit={t(resumeAt ? 'restart' : 'start', text)}
      intro={
        <>
          <p>{t(`dialog.${kind}`, text)}</p>
          {resumeAt && <p>{t('dialog.resume', { step: words.step(resumeAt) })}</p>}
          {kind === 'EOD' && !resumeAt && <p>{t('dialog.tills')}</p>}
        </>
      }
      outcome={openTills ? <OpenTills detail={phase.error.detail ?? ''} /> : stopped ? null : undefined}
      payload={() => ({ kind, businessDate, ...(failAtStep && { failAtStep }) })}
      onAnswer={(answer) => void follow(answer)}
      onClose={onClose}
      onPosted={({ result }) => show(result?.runId)}
    >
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
    </CommandDialog>
  )
}
