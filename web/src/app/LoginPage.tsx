import { users } from '@contracts/fixtures/seed-core.json'
import { useEffect, useState } from 'react'
import { ClientFailure, type FailureKind, type LoginControls, type SignInState } from '@/data/client'
import { useSession } from '@/data/session'
import { common } from '@/i18n/common.id'
import { errorText } from '@/i18n/errors'
import { LANGUAGES, languageStore, useLanguage, useT, useText } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { server } from '@/i18n/server.id'
import { say, usePageMessage } from '@/lib/dock'
import { navigate } from '@/lib/router'
import { Button } from '@/ui/Button'
import { MessageLine } from '@/ui/Dock'
import { ErrorSummary, type FieldError } from '@/ui/ErrorSummary'
import { FieldRow, FormGrid, TextInput } from '@/ui/Field'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Notice } from '@/ui/States'
import { Segments } from '@/ui/Tabs'
import styles from './LoginPage.module.css'
import { Brand } from './Menu'
import { StatusLine } from './StatusLine'
import { UserRow, UsersByBranch } from './UserList'

const USER = 'login-user'
const PASSWORD = 'login-password'
const LANGUAGE_NAMES = { en: 'English', id: 'Indonesia' } as const
/** The service identity of the channels is no person. */
const STAFF = users.filter(({ role }) => role !== 'CHANNEL')

type Problem = { kind: FailureKind; symbol?: string }

/** Only the server decides who may in. This page says what it answered, and tells a wrong password from a server that is away. */
function useProblemText(): (problem: Problem) => string {
  const t = useT(server)
  const word = useT(common)
  const text = useText()
  return ({ kind, symbol }) => {
    if (kind === 'OFFLINE') return word('offline.title')
    if (kind === 'THROTTLED') return t('throttled')
    if (kind === 'NO_REPLY' || kind === 'UNUSABLE') return t('silent')
    return !symbol || symbol === 'UNAUTHENTICATED' || symbol === 'VALIDATION_FAILED' ? t('failed') : text(errorText(symbol))
  }
}

function EnginePart() {
  const t = useT(server)
  const word = useT(common)
  const { mode, failure, retry } = useSession()
  const silent = failure !== undefined && failure.kind !== 'UNAUTHENTICATED'
  return (
    <Section title={t('engine')}>
      <div className={styles.engine} role="status">
        {silent ? (
          <>
            <p>
              <strong>{t('engine.silent')}.</strong> {t('engine.silent.body')}
            </p>
            <Button onClick={retry}>{t('engine.again')}</Button>
          </>
        ) : mode ? (
          <>
            <ProvenanceTag mode={mode} />
            <p>{word(`mode.${mode}.long`)}</p>
          </>
        ) : (
          <p>{t('engine.asking')}</p>
        )}
      </div>
    </Section>
  )
}

function Ended({ ended }: { ended: NonNullable<Extract<SignInState, { at: 'SIGNED_OUT' }>['ended']> }) {
  const t = useT(server)
  const word = useT(common)
  const { mode } = useSession()
  const { why, userId, engine } = ended
  return (
    <div className={styles.ended}>
      <Notice tone="wait" title={t(`ended.${why}`)}>
        <p>{why === 'EXPIRED' ? t('ended.EXPIRED.body', { user: userId }) : t('ended.ENGINE.body', { before: word(`mode.${engine}`), now: word(`mode.${mode ?? 'PENDING'}`) })}</p>
      </Notice>
    </div>
  )
}

export function LoginPage({ login, state }: { login: LoginControls; state: Extract<SignInState, { at: 'SIGNED_OUT' }> }) {
  const t = useT(server)
  const menu = useT(nav)
  const language = useLanguage()
  const textOf = useProblemText()
  const { ended } = state
  const [userId, setUserId] = useState(ended?.userId ?? '')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<Problem>()
  const [attempt, setAttempt] = useState(0)
  const [missing, setMissing] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  usePageMessage(problem ? { text: textOf(problem), tone: 'fail' } : { text: t('message') })
  useEffect(() => {
    document.title = `${t('title')} | Nexus400`
  }, [t])
  useEffect(() => document.getElementById(ended ? PASSWORD : USER)?.focus(), [ended])

  const errorOf = (field: string) => (missing.includes(field) ? t(field === USER ? 'user.empty' : 'password.empty') : undefined)
  const errors: readonly FieldError[] = missing.map((field) => ({ field, text: errorOf(field)! }))

  const submit = async () => {
    const wanted = userId.trim().toUpperCase()
    const empty = [...(wanted ? [] : [USER]), ...(password ? [] : [PASSWORD])]
    setMissing(empty)
    setAttempt((count) => count + 1)
    if (empty.length === 1) document.getElementById(empty[0]!)?.focus()
    if (empty.length > 0) return
    setBusy(true)
    try {
      const user = await login.signIn(wanted, password)
      // Only the person whose session ended goes on where it ended. The page of somebody else may hold a customer they never looked for.
      if (ended && user.userId !== ended.userId) navigate('/', { replace: true })
      say({ text: t('message.signedIn', { name: user.name }), tone: 'ok' })
    } catch (error) {
      setProblem(error instanceof ClientFailure ? { kind: error.kind, symbol: error.symbol } : { kind: 'UNUSABLE' })
      setPassword('')
      setBusy(false)
      document.getElementById(PASSWORD)?.focus()
    }
  }

  return (
    <>
      <StatusLine />
      <main className={styles.login} id="main">
        <Brand />
        <Page title={t('title')} sub={t('sub')} tools={<Segments label={menu('strip.language')} value={language} onChange={languageStore.set} options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))} />}>
          {ended && <Ended ended={ended} />}
          <Sheet>
            <Section title={t('signIn')}>
              <form
                className={styles.form}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!busy) void submit()
                }}
              >
                <ErrorSummary errors={errors} attempt={attempt} />
                <FormGrid>
                  <FieldRow id={USER} label={t('user')} error={errorOf(USER)}>
                    <TextInput id={USER} mono autoComplete="username" autoCapitalize="characters" maxLength={10} invalid={missing.includes(USER)} value={userId} onChange={(event) => setUserId(event.target.value)} />
                  </FieldRow>
                  <FieldRow id={PASSWORD} label={t('password')} hint={t('password.hint')} error={errorOf(PASSWORD)}>
                    <TextInput id={PASSWORD} type="password" autoComplete="current-password" maxLength={128} hinted invalid={missing.includes(PASSWORD)} value={password} onChange={(event) => setPassword(event.target.value)} />
                  </FieldRow>
                </FormGrid>
                <div className={styles.send}>
                  <Button type="submit" look="primary" busy={busy}>
                    {t('submit')}
                  </Button>
                  <MessageLine />
                </div>
              </form>
            </Section>
            <EnginePart />
            <Section title={t('staff')} note={t('staff.note')}>
              <UsersByBranch users={STAFF} beside>
                {(user) => (
                  <UserRow
                    user={user}
                    current={user.userId === userId.trim().toUpperCase()}
                    onChoose={() => {
                      setUserId(user.userId)
                      setMissing([])
                      setProblem(undefined)
                      document.getElementById(PASSWORD)?.focus()
                    }}
                  />
                )}
              </UsersByBranch>
            </Section>
          </Sheet>
        </Page>
      </main>
    </>
  )
}
