import { useBank } from '@/data/context'
import type { Schemas } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { server as words } from '@/i18n/server.id'
import { useNames } from '@/i18n/useNames'
import { formatDateTime } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore, type Store } from '@/lib/store'
import type { SignInState } from '@/data/client'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import styles from './SessionDialog.module.css'

function useServiceText(): (service: Schemas['NativeStatus'], expected: boolean) => string {
  const t = useT(words)
  return ({ state, serviceVersion }, expected) => {
    if (state === 'AVAILABLE') return t('session.ibmi.ready', { build: serviceVersion ?? '' })
    return expected ? t(`native.${state}`) : t('session.ibmi.none')
  }
}

function Until({ state }: { state: Store<SignInState> }) {
  const language = useLanguage()
  const signIn = useStore(state)
  return signIn.at === 'SIGNED_IN' ? formatDateTime(signIn.expiresAt, language) : null
}

/** Who is signed in, until when, and what exactly answers: the first questions when two screens disagree. */
export function SessionDialog({ onClose }: { onClose: () => void }) {
  const t = useT(words)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const serviceText = useServiceText()
  const { client } = useBank()
  const { user, mode, server, signOut } = useSession()
  const { data: me } = useRead('auth/me', {})
  if (!user || !client.login) return null
  return (
    <Dialog
      title={t('session')}
      onClose={onClose}
      footer={
        <>
          <Button
            onClick={() => {
              onClose()
              navigate('/', { replace: true })
              signOut?.()
            }}
          >
            {t('signOut')}
          </Button>
          <p className={styles.note}>{t('signOut.note')}</p>
        </>
      }
    >
      <Facts
        items={[
          { label: t('user'), value: <>{user.name} <span className="mono">{user.userId}</span></> },
          { label: t('session.role'), value: name('role', user.role) },
          { label: t('session.branch'), value: `${name('branch', user.branch)} ${user.branch}` },
          { label: t('session.until'), value: <Until state={client.login.state} /> },
          me && { label: t('session.authority'), wide: true, value: me.authority.length > 0 ? me.authority.map(({ currency, amount }) => <span key={currency} className={styles.limit}>{formatMoneyWithSymbol(amount, currency)}</span>) : t('session.authority.none') },
        ]}
      />
      <h3 className={styles.part}>{t('session.server')}</h3>
      {mode && (
        <p className={styles.engine}>
          <ProvenanceTag mode={mode} /> {word(`mode.${mode}.long`)}
        </p>
      )}
      {server && (
        <Facts
          items={[
            { label: t('session.engine'), value: `${server.engine.name} ${server.engine.version}` },
            { label: t('session.database'), value: `${server.database.product} ${server.database.version ?? t('session.database.away')}` },
            { label: t('session.build'), value: <><span className="mono">{server.build.commit ?? t('session.build.unknown')}</span>{server.build.builtAt && `, ${formatDateTime(server.build.builtAt, language)}`}</> },
            { label: t('session.ibmi'), value: serviceText(server.native, mode === 'NATIVE') },
          ]}
        />
      )}
    </Dialog>
  )
}
