import { languageStore, useLanguage, useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { server as serverWords } from '@/i18n/server.id'
import { useSession } from '@/data/session'
import { Dialog } from '@/ui/Dialog'
import { Segments } from '@/ui/Tabs'
import { DENSITIES, densityStore, THEMES, themeStore, useDensity, useTheme } from './preferences'
import { ResetSandbox } from './ResetSandbox'
import styles from './Shell.module.css'

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT(nav)
  const language = useLanguage()
  const theme = useTheme()
  const density = useDensity()
  const s = useT(serverWords)
  const { reset, actAs } = useSession()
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
              <ResetSandbox onDone={onClose} />
            </dd>
          </>
        )}
      </dl>
    </Dialog>
  )
}
