import { useEffect, useEffectEvent, useRef } from 'react'
import { session } from '@/i18n/session.id'
import { useT } from '@/i18n/core'
import { useLinear } from '@/ui/terminal/linear'
import { place } from '@/ui/terminal/Panel'
import { Text } from '@/ui/terminal/parts'
import styles from './Session.module.css'

/** Roll keys of a list. The word at the right says whether more lines follow, as a subfile does. */
export function Roll({ row, page, pages, onPage }: { row: number; page: number; pages: number; onPage: (page: number) => void }) {
  const t = useT(session)
  const linear = useLinear()
  const keys = useRef<HTMLSpanElement>(null)
  const more = page + 1 < pages
  const turn = (step: number) => {
    const next = page + step
    if (next < 0 || next >= pages) return
    onPage(next)
    // The keys stand below the lines, so a phone has to go back up to the first one.
    if (linear) keys.current?.closest('section')?.scrollIntoView({ block: 'start' })
  }
  const roll = useEffectEvent(turn)
  useEffect(() => {
    if (pages < 2) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'PageDown' && event.key !== 'PageUp') return
      event.preventDefault()
      roll(event.key === 'PageDown' ? 1 : -1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pages])
  if (linear && pages < 2) return null
  return (
    <>
      {pages > 1 && (
        <span ref={keys} className={styles.roll} style={place(row, 2, 60)}>
          <button type="button" disabled={page === 0} onMouseDown={(event) => event.preventDefault()} onClick={() => turn(-1)}>
            PageUp={t('list.up')}
          </button>
          <button type="button" disabled={!more} onMouseDown={(event) => event.preventDefault()} onClick={() => turn(1)}>
            PageDown={t('list.down')}
          </button>
        </span>
      )}
      <Text row={row} col={70} span={11} end colour="wht">
        {t(more ? 'list.more' : 'list.bottom')}
      </Text>
    </>
  )
}
