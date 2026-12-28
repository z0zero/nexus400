import { useState } from 'react'
import { languageStore, useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'
import { server as serverWords } from '@/i18n/server.id'
import { useSession } from '@/data/session'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Segments } from '@/ui/Tabs'
import { DENSITIES, densityStore, THEMES, themeStore, useDensity, useTheme } from './preferences'
import styles from './Shell.module.css'

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT(nav)
  const word = useT(common)
  const language = useLanguage()
  const theme = useTheme()
  const density = useDensity()
  const s = useT(serverWords)
  const { reset, actAs } = useSession()
  const [asking, setAsking] = useState(false)
  const [state, setState] = useState<'BUSY' | 'DONE' | 'FAILED'>()
  /** The answer stands here and not in the message line, which every page writes again while it reads the new books. */
  const resetNow = async () => {
    setState('BUSY')
    try {
      await reset?.()
      setAsking(false)
      setState('DONE')
    } catch {
      setState('FAILED')
    }
  }
  return (
    <Dialog title={t('strip.settings')} onClose={onClose}>
      <dl className={styles.settings}>
        <dt>{t('strip.language')}</dt>
        <dd>
          <Segments
            label={t('strip.language')}
            value={language}
            onChange={languageStore.set}
            options={[
              { value: 'en', label: 'English' },
              { value: 'id', label: 'Indonesia' },
            ]}
          />
        </dd>
        <dt>{t('strip.theme')}</dt>
        <dd>
          <Segments label={t('strip.theme')} value={theme} onChange={themeStore.set} options={THEMES.map((value) => ({ value, label: t(`strip.theme.${value}`) }))} />
        </dd>
        <dt>{t('strip.density')}</dt>
        <dd>
          <Segments label={t('strip.density')} value={density} onChange={densityStore.set} options={DENSITIES.map((value) => ({ value, label: t(`strip.density.${value}`) }))} />
        </dd>
        {reset && (
          <>
            <dt>{t('user.reset')}</dt>
            <dd className={styles.reset}>
              <p>{actAs ? t('user.reset.help') : s('reset.help')}</p>
              {state === 'DONE' && <p role="status">{t('user.reset.done')}</p>}
              {state === 'FAILED' && <p role="alert">{s('reset.failed')}</p>}
              {asking ? (
                <>
                  <Button look="primary" busy={state === 'BUSY'} onClick={() => void resetNow()}>
                    {t('user.reset.confirm')}
                  </Button>{' '}
                  <Button onClick={() => setAsking(false)}>{word('cancel')}</Button>
                </>
              ) : (
                <Button onClick={() => setAsking(true)}>{t('user.reset')}</Button>
              )}
            </dd>
          </>
        )}
      </dl>
    </Dialog>
  )
}
