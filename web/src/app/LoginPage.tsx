import { useState } from 'react'
import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { ClientFailure, type LoginControls } from '@/data/client'
import { usePageMessage } from '@/lib/dock'
import { Button } from '@/ui/Button'
import { FieldRow, FormGrid, TextInput } from '@/ui/Field'
import { MessageLine } from '@/ui/Dock'
import { Page, Sheet } from '@/ui/Sheet'
import { Brand } from './Menu'
import styles from './LoginPage.module.css'

export function LoginPage({ login }: { login: LoginControls }) {
  const t = useT(nav)
  const [userId, setUserId] = useState('')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<'login.failed' | 'login.offline'>()
  const [busy, setBusy] = useState(false)
  usePageMessage(problem ? { text: t(problem), tone: 'fail' } : { text: t('login.intro') })
  const submit = async () => {
    setBusy(true)
    try {
      await login.signIn(userId.trim().toUpperCase(), password)
    } catch (error) {
      setProblem(error instanceof ClientFailure && error.kind === 'NO_REPLY' ? 'login.offline' : 'login.failed')
      setBusy(false)
    }
  }
  return (
    <main className={styles.login}>
      <Brand />
      <Page title={t('login.title')}>
        <Sheet>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault()
              if (!busy) void submit()
            }}
          >
            <FormGrid>
              <FieldRow id="login-user" label={t('login.user')}>
                <TextInput id="login-user" mono autoComplete="username" required value={userId} onChange={(event) => setUserId(event.target.value)} />
              </FieldRow>
              <FieldRow id="login-password" label={t('login.password')} hint={t('login.intro')}>
                <TextInput id="login-password" type="password" autoComplete="current-password" hinted required value={password} onChange={(event) => setPassword(event.target.value)} />
              </FieldRow>
            </FormGrid>
            <Button type="submit" look="primary" busy={busy}>
              {t('login.submit')}
            </Button>
          </form>
          <MessageLine />
        </Sheet>
      </Page>
    </main>
  )
}
