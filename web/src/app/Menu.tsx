import { useT, useText } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useSession } from '@/data/session'
import { href } from '@/lib/router'
import { cx } from '@/ui/cx'
import { Mark } from '@/ui/icons'
import { GROUPS } from './area'
import { MENU } from './routes'
import styles from './Shell.module.css'

export function Brand() {
  return (
    <a className={styles.brand} href={href('/')}>
      <span className={styles.plate} data-plate>
        <Mark />
      </span>
      Nexus400
    </a>
  )
}

export function GoToButton({ onOpen }: { onOpen: () => void }) {
  const t = useT(nav)
  return (
    <button type="button" className={styles.goto} onClick={onOpen} aria-keyshortcuts="Control+K" aria-haspopup="dialog">
      {t('goto')} <kbd>Ctrl K</kbd>
    </button>
  )
}

/** Options keep their number, so people can learn them. Pages the role cannot open are left out. */
export function NumberedMenu({ current, onChoose }: { current: number | undefined; onChoose?: () => void }) {
  const t = useT(nav)
  const text = useText()
  const { can } = useSession()
  return (
    <nav aria-label={t('menu')}>
      {GROUPS.map((group) => {
        const options = MENU.filter((entry) => entry.group === group && (entry.route.permissions.length === 0 || entry.route.permissions.some(can)))
        if (options.length === 0) return null
        return (
          <section key={group} className={styles.group}>
            <h2 className={styles.groupName}>{t(`group.${group}`)}</h2>
            <ul>
              {options.map(({ option, route }) => (
                <li key={option}>
                  <a className={styles.option} href={href(route.path)} aria-current={option === current ? 'page' : undefined} onClick={onChoose}>
                    <span className={cx('mono', styles.number)}>{option}</span>
                    {text(route.title)}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </nav>
  )
}
