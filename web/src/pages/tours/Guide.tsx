import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { start } from '@/i18n/start.id'
import { tours } from '@/i18n/tours.id'
import { expectHeading } from '@/lib/arrival'
import { say } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { currentHash, navigate, parseLocation, useLocation } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { Button, ButtonRow } from '@/ui/Button'
import { cx } from '@/ui/cx'
import { wholeNumbers } from '@/ui/wholeNumbers'
import { advance, isOver, placeOf } from './advance'
import styles from './Guide.module.css'
import { goToTarget } from './point'
import { tourStore, type Progress } from './progress'
import { makeProbe, pageOf } from './steps'
import { useScene } from './useScene'
import { useWords } from './useWords'

/** Keeps the end of every page above the guide, however tall its text is. */
function useRoom() {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const { style } = document.documentElement
    const measure = () => style.setProperty('--guide', `${box.current?.offsetHeight ?? 0}px`)
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (box.current) observer?.observe(box.current)
    return () => {
      observer?.disconnect()
      style.removeProperty('--guide')
    }
  }, [])
  return box
}

const leave = () => tourStore.set(null)
const setStatus = (status: Progress['status']) => tourStore.set((progress) => progress && { ...progress, status })

/** The step again, inside the dialog that covers the page. F1 works there too, although a dialog hides all other keys. */
function ShowMe({ marked, show, ...look }: { marked: boolean; show: () => void; look?: 'quiet' }) {
  const t = useT(tours)
  // The place stays taken while the page is still loading. A button that came later would push its neighbours from under the pointer.
  return (
    <Button {...look} onClick={show} className={marked ? undefined : styles.waiting}>
      {t('show')}
    </Button>
  )
}

function InDialog({ slot, title, body, show, children }: { slot: Element; title: string; body: string; show: () => void; children: ReactNode }) {
  const t = useT(tours)
  const box = useRef<HTMLDivElement>(null)
  useKeys([{ key: 'F1', label: t('guide'), run: () => (box.current?.contains(document.activeElement) ? show() : box.current?.focus()) }])
  return createPortal(
    <div ref={box} className={styles.inDialog} tabIndex={-1} role="group" aria-label={t('guide')}>
      <h3>{title}</h3>
      <p>{wholeNumbers(body)}</p>
      {children}
    </div>,
    slot,
  )
}

function Paused({ progress }: { progress: Progress }) {
  const t = useT(tours)
  const s = useT(start)
  const { steps, index } = placeOf(progress)
  const resume = useRef<HTMLButtonElement>(null)
  useEffect(() => resume.current?.focus({ preventScroll: true }), [])
  return (
    <div className={styles.paused}>
      <p role="status">{t('paused', { tour: s(progress.tour), step: index + 1, count: steps.length })}</p>
      <ButtonRow>
        <Button ref={resume} look="quiet" onClick={() => setStatus('RUNNING')}>
          {t('resume')}
        </Button>
        <LeaveButton />
      </ButtonRow>
    </div>
  )
}

function LeaveButton() {
  const t = useT(tours)
  return (
    <Button
      look="quiet"
      onClick={() => {
        leave()
        say({ text: t('left') })
        expectHeading()
      }}
    >
      {t('leave')}
    </Button>
  )
}

function Running({ progress }: { progress: Progress }) {
  const t = useT(tours)
  const s = useT(start)
  const words = useWords()
  const { client } = useBank()
  const { user, users, actAs } = useSession()
  const { path } = useLocation()
  const narrow = useMedia(NARROW)
  const scene = useScene(true)
  const box = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const { steps, index, step: current } = placeOf(progress)
  // Looking back changes nothing. The next step that gets done brings the tour forward again.
  const [back, setBack] = useState<{ from: string; index: number }>()
  const shown = back?.from === current.id ? back.index : index
  const step = steps[shown]!
  const earlier = shown < index
  const [hidden, setHidden] = useState<string>()
  const collapsed = narrow && hidden === current.id && !scene.slot

  const { tour, facts } = progress
  // The last step has no next one that could tell its result.
  const over = isOver(progress) && !earlier
  const title = words(tour, step.id, 'title', facts)
  const body = words(tour, step.id, over && step.check ? 'done' : 'body', facts)
  const before = over ? undefined : steps[shown - 1]
  const done = before?.check && progress.done[before.id] === 'DONE' ? words(tour, before.id, 'done', facts) : undefined
  const page = pageOf(step, facts)
  const stranger = step.user !== undefined && step.user !== user?.userId
  const elsewhere = parseLocation(page).path !== path
  const person = users.find(({ userId }) => userId === step.user)

  // The focus moves in the same turn as the text, so a quick Tab afterwards starts from the heading and not from the old button.
  const [calls, call] = useReducer((count: number) => count + 1, 0)
  useLayoutEffect(() => {
    if (calls > 0) heading.current?.focus({ preventScroll: true })
  }, [calls])
  const toGuide = () => {
    setHidden(undefined)
    call()
  }
  const show = () => goToTarget(isOver(progress) ? [] : (current.target ?? []))
  useKeys([
    {
      key: 'F1',
      label: t('guide'),
      run: () => {
        if (!box.current?.contains(document.activeElement) || !show()) toGuide()
      },
    },
  ])

  // On a phone the keyboard and the guide would leave no room for the field.
  useEffect(() => {
    if (!narrow) return
    const fold = ({ target }: FocusEvent) => {
      if (target instanceof Element && target.matches('main :is(input, select, textarea)')) setHidden(current.id)
    }
    document.addEventListener('focusin', fold)
    return () => document.removeEventListener('focusin', fold)
  }, [narrow, current.id])

  const go = () => {
    if (stranger && step.user) actAs?.(step.user)
    if (elsewhere) navigate(page)
    else toGuide()
  }
  const finish = () => {
    setStatus('FINISHED')
    navigate(`/tours/${tour}`)
  }
  const goOn = (mark: 'DONE' | 'SKIPPED') => {
    const next = advance(progress, mark)
    tourStore.set(next)
    if (isOver(next)) finish()
    else toGuide()
  }
  const fill = async () => {
    await step.fill?.(makeProbe(client, parseLocation(currentHash()).path, progress.since, facts))
    say({ text: t('filled') })
  }

  const last = shown === steps.length - 1
  const main: ReactNode = earlier ? (
    <Button look="primary" onClick={() => setBack(undefined)}>
      {t('forward')}
    </Button>
  ) : over ? (
    <Button look="primary" onClick={finish}>
      {t('finish')}
    </Button>
  ) : stranger || elsewhere ? (
    <Button look="primary" onClick={go}>
      {stranger ? t('act', { name: person?.name ?? step.user! }) : t('open')}
    </Button>
  ) : !step.check ? (
    <Button look="primary" onClick={() => goOn('DONE')}>
      {t(last ? 'finish' : 'next')}
    </Button>
  ) : (
    step.target && <ShowMe marked={scene.marked} show={show} />
  )

  return (
    <div ref={box} className={cx(styles.running, collapsed && styles.collapsed)}>
      <div className={styles.stub}>
        <span className={styles.tour}>{s(tour)}</span>
        <span>{t('place', { step: shown + 1, count: steps.length })}</span>
      </div>
      <div className={styles.text}>
        {done && !collapsed && <p className={styles.done}>{done}</p>}
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {!collapsed && <p>{wholeNumbers(body)}</p>}
      </div>
      <div className={styles.actions}>
        {!collapsed && (
          <div className={styles.main}>
            {step.fill && !earlier && !over && !stranger && !elsewhere && <Button onClick={() => void fill()}>{t('fill')}</Button>}
            {main}
          </div>
        )}
        <div className={styles.quiet}>
          {collapsed ? (
            <Button look="quiet" aria-expanded={false} onClick={toGuide}>
              {t('expand')}
            </Button>
          ) : (
            <>
              {shown > 0 && (
                <Button look="quiet" onClick={() => setBack({ from: current.id, index: shown - 1 })}>
                  {t('back')}
                </Button>
              )}
              {!earlier && !over && step.check && (
                <Button look="quiet" onClick={() => goOn('SKIPPED')}>
                  {t('skip')}
                </Button>
              )}
              <Button look="quiet" onClick={() => setStatus('PAUSED')}>
                {t('pause')}
              </Button>
              <LeaveButton />
            </>
          )}
        </div>
      </div>
      <p className="visually-hidden" role="status">
        {[done, t('place', { step: shown + 1, count: steps.length }) + '.', `${title}.`, body].filter(Boolean).join(' ')}
      </p>
      {scene.slot && (
        <InDialog slot={scene.slot} title={title} body={body} show={show}>
          {step.target && !over && <ShowMe marked={scene.marked} show={show} look="quiet" />}
        </InDialog>
      )}
    </div>
  )
}

/** One step of a guided tour. It stands above the message line, covers nothing and never holds the focus. */
export default function Guide({ progress }: { progress: Progress }) {
  const t = useT(tours)
  const room = useRoom()
  return (
    <div ref={room} className={styles.guide} role="region" aria-label={t('guide')} data-tour data-print="hide">
      {progress.status === 'PAUSED' ? <Paused progress={progress} /> : <Running key={progress.tour} progress={progress} />}
    </div>
  )
}
