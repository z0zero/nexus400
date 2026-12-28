import { useState } from 'react'
import { useBank } from '@/data/context'
import { createDesks, useDesk } from '@/data/serviceDesk'
import type { IntentPhase } from '@/data/intent'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT, useText } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { intentMessage } from '@/i18n/intentMessage'
import { common } from '@/i18n/common.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { href, navigate } from '@/lib/router'
import { ErrorSummary } from '@/ui/ErrorSummary'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select, TextInput } from '@/ui/Field'
import { EffectBlock, EffectNote, FormSheet } from '@/ui/ServiceForm'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { Page } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import { ProfileFields, useNamesakes, type ProfileErrors } from './ProfileFields'
import { useRiskThreshold } from './useRiskThreshold'
import { profileProblems, RISKS, sameName, TYPES, type Profile } from './rules'
import styles from './Customers.module.css'

const FORM = 'register-customer'
const ID = 'customer'
const SHOWN = 5
const EMPTY = { name: '', type: 'INDIVIDUAL', riskRating: 'LOW', email: '', phone: '', another: false }
const deskOf = createDesks('customers.new', EMPTY)

export default function RegisterPage() {
  const t = useT(customers)
  const word = useT(common)
  const text = useText()
  const name = useNames()
  const language = useLanguage()
  const { client } = useBank()
  const { user } = useSession()
  const { draft, intent, change } = useDesk(deskOf)
  const [errors, setErrors] = useState<ProfileErrors>({})
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)
  const { data: day } = useRead('system/business-day', {})
  const { similar, same } = useNamesakes(draft.name)
  const threshold = useRiskThreshold()
  const branch = user?.branch ?? ''
  const { phase } = intent
  const sending = phase.at === 'SENDING'
  const riskRating = RISKS.find((risk) => risk === draft.riskRating) ?? 'LOW'
  const type = TYPES.find((one) => one === draft.type) ?? 'INDIVIDUAL'
  const profile: Profile = { name: draft.name, riskRating, email: draft.email, phone: draft.phone }

  const settle = (after: IntentPhase) => {
    if (after.at !== 'DONE') return
    deskOf(user?.userId ?? '').clear()
    navigate(`/customers/${after.result.result?.cifNo ?? ''}?registered=1`)
  }
  /** Reads the names again, because a colleague may have opened the same file a minute ago. */
  const send = async () => {
    if (intent.locked || checking) return
    setChecking(true)
    const wanted = draft.name.trim()
    const known = wanted ? await readFresh(client, 'customers', { query: wanted, size: 50 }).catch(() => undefined) : undefined
    const namesake = !draft.another && (known?.items ?? same).some((file) => sameName(file.name, wanted))
    const found = profileProblems(profile, { namesake, blankAllowed: true })
    setChecking(false)
    setErrors(found)
    setAttempt((count) => count + 1)
    const fields = Object.keys(found)
    if (fields.length === 1) document.getElementById(`${ID}-${fields[0]}`)?.focus()
    if (fields.length > 0) return
    const email = draft.email.trim()
    const phone = draft.phone.trim()
    settle(await intent.send('CIF_CREATE', { name: wanted, type, branch, riskRating, ...(email && { email }), ...(phone && { phone }) }))
  }
  const problems = Object.entries(errors).flatMap(([field, problem]) => (problem ? [{ field: `${ID}-${field}`, text: t(`error.${problem}`) }] : []))
  const [only] = problems
  usePageMessage(only ? { text: problems.length > 1 ? word('problem.title') : only.text, tone: 'fail' } : intentMessage(phase, text, { draft: t('new.message'), sending: t('sending') }))
  usePrimaryAction(phase.at === 'UNKNOWN' ? undefined : { label: t('register'), form: FORM, busy: sending || checking })

  const update = (next: Partial<Profile>) => {
    change('name' in next ? { ...next, another: false } : next)
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !(field in next))))
  }
  return (
    <Page title={t('new.title')} code="NXCIF03" sub={t('new.sub')}>
      <FormSheet
        id={FORM}
        onSubmit={() => void send()}
        outcome={<IntentOutcome intent={intent} onSettled={settle} />}
        effect={
          <>
            <EffectBlock title={t('new.file')}>
              <Facts
                layout="pairs"
                items={[
                  { label: t('col.name'), value: draft.name.trim() || t('new.waiting') },
                  { label: t('col.cif'), value: t('new.number', { start: branch }) },
                  { label: t('col.status'), value: <StatusWord code="ACTIVE" /> },
                  day && { label: t('profile.opened'), value: formatDate(day.businessDate, language) },
                  { label: t('accounts'), value: t('new.accounts') },
                  riskRating === 'HIGH' && threshold !== undefined && { label: t('new.risk'), value: t('new.risk.high', { amount: threshold }) },
                ]}
              />
            </EffectBlock>
            <EffectBlock title={t('new.similar')}>
              {similar.length === 0 ? (
                <p className="help">{t(draft.name.trim().length < 3 ? 'new.similar.waiting' : 'new.similar.none')}</p>
              ) : (
                <ul className={styles.similar}>
                  {similar.slice(0, SHOWN).map((file) => (
                    <li key={file.cifNo}>
                      <a href={href(`/customers/${file.cifNo}`)}>{file.name}</a>
                      <span className="mono">{file.cifNo}</span>
                      <span>{name('branch', file.branch)}</span>
                    </li>
                  ))}
                  {similar.length > SHOWN && <li>{t('new.similar.more', { count: similar.length - SHOWN })}</li>}
                </ul>
              )}
            </EffectBlock>
            <EffectNote>{t('new.note')}</EffectNote>
          </>
        }
      >
        <ErrorSummary attempt={attempt} errors={problems} />
        <ProfileFields
          id={ID}
          profile={profile}
          errors={errors}
          readOnly={intent.locked}
          same={same}
          another={draft.another}
          onAnother={(another) => {
            change({ another })
            setErrors((current) => ({ ...current, name: undefined }))
          }}
          onChange={update}
          blank={{ email: t('new.email.hint'), phone: t('new.phone.hint') }}
        >
          <FieldRow id="customer-type" label={t('profile.type')} hint={t('new.type.hint')}>
            <Select id="customer-type" hinted disabled={intent.locked} value={type} onChange={(event) => change({ type: event.target.value })}>
              {TYPES.map((one) => (
                <option key={one} value={one}>
                  {name('customerType', one)}
                </option>
              ))}
            </Select>
          </FieldRow>
          <FieldRow id="customer-own-branch" label={t('branch')} hint={t('new.branch.hint')}>
            <TextInput id="customer-own-branch" hinted readOnly value={`${name('branch', branch)} ${branch}`} />
          </FieldRow>
        </ProfileFields>
      </FormSheet>
    </Page>
  )
}
