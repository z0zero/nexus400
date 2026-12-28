import { useState } from 'react'
import type { Account, CustomerDetail } from '@/data/contract'
import { useIntent } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { say } from '@/lib/dock'
import { CommandDialog } from '@/ui/CommandDialog'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { StatusWord } from '@/ui/StatusWord'
import { ProfileFields, useNamesakes, type ProfileErrors } from './ProfileFields'
import { changesOf, openAccounts, profileProblems, type Changes, type Profile } from './rules'
import { useRiskThreshold } from './useRiskThreshold'
import styles from './Customers.module.css'

const ID = 'edit'

/** Shows each change as old and new value, so a wrong field is seen before it is sent. */
export function EditDialog({ file, onClose }: { file: CustomerDetail; onClose: () => void }) {
  const t = useT(customers)
  const name = useNames()
  const intent = useIntent()
  const threshold = useRiskThreshold()
  const [profile, setProfile] = useState<Profile>({ name: file.name, riskRating: file.riskRating, email: file.email, phone: file.phone })
  const [another, setAnother] = useState(false)
  const [errors, setErrors] = useState<ProfileErrors>({})
  const [unchanged, setUnchanged] = useState(false)
  const { same } = useNamesakes(profile.name, file.cifNo)
  const changes = changesOf(file, profile)
  const shown = (field: keyof Changes, value: string) => (field === 'riskRating' ? name('risk', value) : value.trim() || t('edit.blank'))
  const fields = (['name', 'riskRating', 'email', 'phone'] as const).filter((field) => changes[field] !== undefined)
  const label = { name: t('form.name'), riskRating: t('profile.risk'), email: t('profile.email'), phone: t('profile.phone') }
  return (
    <CommandDialog
      title={t('edit.title', { cif: file.cifNo })}
      operation="CIF_UPDATE"
      intent={intent}
      submit={t('edit.save')}
      sending={t('sending')}
      size="wide"
      intro={<p>{t('edit.body')}</p>}
      payload={() => {
        const found = profileProblems(profile, { namesake: changes.name !== undefined && same.length > 0 && !another, blankAllowed: false })
        setErrors(found)
        setUnchanged(fields.length === 0)
        const [first] = Object.keys(found)
        if (first ?? fields.length === 0) {
          document.getElementById(`${ID}-${first ?? 'name'}`)?.focus()
          return undefined
        }
        return { cifNo: file.cifNo, ...changes }
      }}
      effect={
        <div className={styles.changes} role="status">
          {fields.length === 0 ? (
            <p className={unchanged ? styles.problem : 'help'}>{t(unchanged ? 'edit.unchanged' : 'edit.waiting')}</p>
          ) : (
            <Facts layout="pairs" items={fields.map((field) => ({ label: label[field], value: <><s>{shown(field, file[field])}</s> <strong>{shown(field, profile[field])}</strong></> }))} />
          )}
          {changes.riskRating === 'HIGH' && threshold && <p>{t('new.risk.high', { amount: threshold })}</p>}
        </div>
      }
      note={t('noApproval')}
      onClose={onClose}
      onDone={() => say({ text: t('edit.done', { fields: fields.map((field) => label[field]).join(', ') }), tone: 'ok' })}
    >
      <ProfileFields
        id={ID}
        profile={profile}
        errors={errors}
        readOnly={intent.locked}
        same={changes.name === undefined ? [] : same}
        another={another}
        onAnother={(next) => {
          setAnother(next)
          setErrors((current) => ({ ...current, name: undefined }))
        }}
        onChange={(next) => {
          setProfile((current) => ({ ...current, ...next }))
          if ('name' in next) setAnother(false)
          setUnchanged(false)
          setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !(field in next))))
        }}
      />
    </CommandDialog>
  )
}

/** An inactive file opens nothing new. The bank refuses it while an account of any kind is open, so those come first. */
export function StatusDialog({ file, accounts, onClose }: { file: CustomerDetail; accounts: readonly Account[]; onClose: () => void }) {
  const t = useT(customers)
  const name = useNames()
  const intent = useIntent()
  const next = file.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
  const open = next === 'INACTIVE' ? openAccounts(accounts) : []
  const title = t(`status.${next}`)
  return (
    <CommandDialog
      title={title}
      operation="CIF_UPDATE"
      intent={intent}
      submit={open.length === 0 ? title : undefined}
      sending={t('sending')}
      intro={
        open.length === 0 ? (
          <p>{t(`status.${next}.body`, { name: file.name })}</p>
        ) : (
          <>
            <p>{t('status.first', { count: open.length })}</p>
            <ul className={styles.obstacles}>
              {open.map(({ accountNo, productCode }) => (
                <li key={accountNo}>
                  <Identifier value={accountNo} to={`/accounts/${accountNo}`} /> {name('product', productCode)}
                </li>
              ))}
            </ul>
          </>
        )
      }
      effect={
        open.length === 0 && (
          <Facts
            layout="pairs"
            items={[
              { label: t('status.now'), value: <StatusWord code={file.status} /> },
              { label: t('status.after'), value: <StatusWord code={next} /> },
            ]}
          />
        )
      }
      note={open.length === 0 ? t('noApproval') : undefined}
      payload={() => ({ cifNo: file.cifNo, status: next })}
      onClose={onClose}
      onDone={() => say({ text: t(`status.${next}.done`), tone: 'ok' })}
    />
  )
}

