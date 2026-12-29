import { useEffect, useEffectEvent, useState } from 'react'
import { useBank } from '@/data/context'
import { useSession } from '@/data/session'
import { currentHash, parseLocation } from '@/lib/router'
import { advance, isOver, placeOf, targetsOf } from './advance'
import { findTarget, frontDialog, mark } from './point'
import { tourStore } from './progress'
import { makeProbe } from './steps'

/** Changes within this time are looked at together. */
const TOGETHER = 60
/** Typing has ended when nothing changed for this long. */
const SETTLED = 1200

export interface Scene {
  /** True when a control of this step is on the screen and marked. */
  marked: boolean
  /** Place inside the dialog in front, where the step is told as well. */
  slot: Element | null
}

const fromGuide = ({ target }: MutationRecord) => (target instanceof Element ? target : target.parentElement)?.closest('[data-tour]')

/**
 * Looks at the bank and the page after every change of the page: is the step done, and where is its control?
 * Nothing is timed or guessed from clicks, so work that was done on another way counts as well.
 */
export function useScene(watching: boolean): Scene {
  const { client } = useBank()
  const { user } = useSession()
  const [scene, setScene] = useState<Scene>({ marked: false, slot: null })

  const look = useEffectEvent(async (typed: { text: string; at: number }): Promise<number | undefined> => {
    const progress = tourStore.get()
    if (!watching || !progress || progress.status !== 'RUNNING') {
      mark(undefined)
      return undefined
    }
    const { step } = placeOf(progress)
    const { path } = parseLocation(currentHash())
    const target = findTarget(targetsOf(progress, { path, userId: user?.userId }))
    mark(target)
    const slot = frontDialog()?.querySelector('[data-tour-slot]') ?? null
    setScene((before) => (before.slot === slot && before.marked === (target !== undefined) ? before : { slot, marked: target !== undefined }))
    if (!step.check || isOver(progress)) return undefined
    const found = await step.check(makeProbe(client, path, progress.since, progress.facts))
    if (!found) return undefined
    if (step.draft) {
      const text = JSON.stringify(step.draft())
      if (text !== typed.text) Object.assign(typed, { text, at: Date.now() })
      if (Date.now() - typed.at < SETTLED) return SETTLED
    }
    // Someone may have paused, left or skipped while the bank was read.
    if (tourStore.get() === progress) tourStore.set(advance(progress, 'DONE', found))
    return undefined
  })

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    let looking = false
    let again = false
    const typed = { text: '', at: 0 }
    const run = async () => {
      timer = undefined
      looking = true
      const wait = await look(typed)
      looking = false
      if (again || wait) schedule(wait && !again ? wait : TOGETHER)
      again = false
    }
    const schedule = (delay = TOGETHER) => {
      if (stopped) return
      if (looking) again = true
      else {
        clearTimeout(timer)
        timer = setTimeout(() => void run(), delay)
      }
    }
    const soon = () => schedule()
    const observer = new MutationObserver((records) => {
      if (records.some((record) => !fromGuide(record))) schedule()
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['open', 'aria-pressed', 'data-tone', 'readonly', 'aria-current'] })
    window.addEventListener('hashchange', soon)
    document.addEventListener('input', soon)
    const forget = tourStore.subscribe(soon)
    schedule()
    return () => {
      stopped = true
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('hashchange', soon)
      document.removeEventListener('input', soon)
      forget()
      mark(undefined)
    }
  }, [watching])
  return scene
}
