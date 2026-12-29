import { useEffect, useRef } from 'react'
import { useLanguage, useT, languageStore, LANGUAGES } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'
import { server } from '@/i18n/server.id'
import { useNames } from '@/i18n/useNames'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { formatDate } from '@/lib/format'
import { useLocation } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { cx } from '@/ui/cx'
import { Icon } from '@/ui/icons'
import styles from './StatusLine.module.css'

/** Who, where, when and which engine. These four facts are visible on every screen. Before the sign-in only the engine is known. */
export function StatusLine({ onUser, onSettings }: { onUser?: () => void; onSettings?: () => void }) {
  const t = useT(nav)
  const s = useT(server)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const narrow = useMedia(NARROW)
  const { mode, user, actAs } = useSession()
  const { data: day, reload } = useRead('system/business-day', {}, { when: user !== undefined })
  const { path } = useLocation()
  const shown = useRef(path)
  // This line never leaves the screen. It is as old as the page below it, so every page brings the day anew.
  useEffect(() => {
    if (shown.current === path) return
    shown.current = path
    void reload()
  }, [path, reload])
  const branch = user && `${name('branch', user.branch)} ${user.branch}`
  const date = day && formatDate(day.businessDate, language)
  return (
    <div className={styles.strip} role="region" aria-label={t('strip.label')} data-print="hide">
      <ul className={styles.facts}>
        <li className={styles.sandbox}>{t('strip.sandbox')}</li>
        {mode && <li data-mode={mode}>{word(`mode.${mode}`)}</li>}
        {day && <li>{name('day', day.state)}</li>}
        {!narrow && branch && <li>{branch}</li>}
        {!narrow && date && (
          <li>
            <span className={styles.label}>{t('strip.businessDate')} </span>
            {date}
          </li>
        )}
      </ul>
      <div className={styles.tools}>
        {narrow && branch && date && (
          <span>
            {branch}, <span className="nowrap">{date}</span>
          </span>
        )}
        {user && onUser && (
          <button type="button" className={styles.tool} onClick={onUser} aria-haspopup="dialog" aria-label={actAs ? t('strip.user', { name: user.name, role: name('role', user.role) }) : s('open', { name: user.name, role: name('role', user.role) })}>
            {user.name} <span className={styles.role}>{name('role', user.role)}</span>
            <Icon name="down" />
          </button>
        )}
        {onSettings && (
          <>
            <span className={styles.wideOnly} role="group" aria-label={t('strip.language')}>
              {LANGUAGES.map((code) => (
                <button key={code} type="button" className={styles.tool} aria-pressed={code === language} onClick={() => languageStore.set(code)} lang={code} aria-label={code === 'en' ? 'EN, English' : 'ID, Bahasa Indonesia'}>
                  <span className={cx(code === language && styles.on)}>{code.toUpperCase()}</span>
                </button>
              ))}
            </span>
            <button type="button" className={cx(styles.tool, styles.wideOnly)} onClick={onSettings} aria-haspopup="dialog">
              {t('strip.settings')}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
