import { useState } from 'react'
import { readAll } from '@/data/collect'
import { useBank } from '@/data/context'
import type { Account, CustomerDetail } from '@/data/contract'
import { useParameter } from '@/data/parameters'
import { useAsSent, useRecordIntent } from '@/data/useIntent'
import { useT, useText } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { say } from '@/lib/dock'
import { formatMoneyWithSymbol } from '@/lib/money'
import { Facts } from '@/ui/Facts'
import { FormGrid } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import type { Problem } from '@/ui/posting/checks'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { StatusWord } from '@/ui/StatusWord'
import { ProfileFields, useNamesakes } from './ProfileFields'
import { changesOf, openAccounts, profileProblems, sameName, type Changes, type Profile, type ProfileField } from './rules'
import styles from './Customers.module.css'

const ID = 'edit'
const FIELDS = ['name', 'riskRating', 'email', 'phone'] as const

/** Shows each change as old and new value, so a wrong field is seen before it is sent. */
export function EditDialog({ file: now, onClose }: { file: CustomerDetail; onClose: () => void }) {
  const t = useT(customers)
  const text = useText()
  const name = useNames()
  const { client } = useBank()
  const intent = useRecordIntent('CIF_UPDATE', now.cifNo)
  const file = useAsSent(now, intent.locked)
  const threshold = useParameter('risk.highRiskCif.idr')
  const [profile, setProfile] = useState<Profile>({ name: file.name, riskRating: file.riskRating, email: file.email ?? '', phone: file.phone ?? '' })
  const [another, setAnother] = useState(false)
  const [problems, setProblems] = useState<readonly Problem<ProfileField>[]>([])
  const [unchanged, setUnchanged] = useState(false)
  const clear = (...fields: readonly string[]) => setProblems((current) => current.filter(({ field }) => !fields.includes(field)))
  const { same } = useNamesakes(profile.name, file.cifNo)
  const changes = changesOf(file, profile)
  const shown = (field: keyof Changes, value: string) => (field === 'riskRating' ? name('risk', value) : value.trim() || t('edit.blank'))
  const fields = FIELDS.filter((field) => changes[field] !== undefined)
  const label = { name: t('form.name'), riskRating: t('profile.risk'), email: t('profile.email'), phone: t('profile.phone') }
  return (
    <CommandDialog
      title={t('edit.title', { cif: file.cifNo })}
      operation="CIF_UPDATE"
      intent={intent}
      submit={t('edit.save')}
      size="wide"
      intro={<p>{t('edit.body')}</p>}
      payload={async () => {
        // The files on the screen may still belong to the name before, so the names are read again.
        const files = changes.name !== undefined && !another ? await readAll(client, 'customers', { query: changes.name ?? '' }).catch(() => same) : []
        const namesake = files.some(({ cifNo, name: known }) => cifNo !== file.cifNo && sameName(known, profile.name))
        // A file without an address keeps none until one is typed.
        const found = profileProblems(profile, { namesake, blankAllowed: false }).filter(({ field }) => field === 'another' || changes[field] !== undefined)
        setProblems(found)
        setUnchanged(fields.length === 0)
        if (found.length > 0 || fields.length === 0) {
          document.getElementById(`${ID}-${found[0]?.field ?? 'name'}`)?.focus()
          return undefined
        }
        return { cifNo: file.cifNo, ...changes }
      }}
      effect={
        <div className={styles.changes} role="status">
          {fields.length === 0 ? (
            <p className={unchanged ? styles.problem : 'help'}>{t(unchanged ? 'edit.unchanged' : 'edit.waiting')}</p>
          ) : (
            <Facts layout="pairs" items={fields.map((field) => ({ label: label[field], value: <><s>{shown(field, file[field] ?? '')}</s> <strong>{shown(field, profile[field])}</strong></> }))} />
          )}
          {changes.riskRating === 'HIGH' && threshold && <p>{t('new.risk.high', { amount: formatMoneyWithSymbol(threshold, 'IDR') })}</p>}
        </div>
      }
      onClose={onClose}
      onPosted={(_, sent) => say({ text: t('edit.done', { fields: FIELDS.filter((field) => sent[field] !== undefined).map((field) => label[field]).join(', ') }), tone: 'ok' })}
    >
      <FormGrid>
        <ProfileFields
          id={ID}
          profile={profile}
          errorOf={(field) => {
            const found = problems.find((problem) => problem.field === field)
            return found && text(found.text)
          }}
          readOnly={intent.locked}
          same={changes.name === undefined ? [] : same}
          another={another}
          onAnother={(next) => {
            setAnother(next)
            clear('another')
          }}
          onChange={(next) => {
            setProfile((current) => ({ ...current, ...next }))
            if ('name' in next) setAnother(false)
            setUnchanged(false)
            clear(...Object.keys(next), ...('name' in next ? ['another'] : []))
          }}
        />
      </FormGrid>
    </CommandDialog>
  )
}

const otherThan = (status: CustomerDetail['status']) => (status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE')

/** An inactive file opens nothing new. The bank refuses it while an account of any kind is open, so those come first. */
export function StatusDialog({ file: now, accounts, onClose }: { file: CustomerDetail; accounts: readonly Account[]; onClose: () => void }) {
  const t = useT(customers)
  const name = useNames()
  const intent = useRecordIntent('CIF_UPDATE', `${now.cifNo}.${otherThan(now.status)}`)
  const file = useAsSent(now, intent.locked)
  const next = otherThan(file.status)
  const open = next === 'INACTIVE' ? openAccounts(accounts) : []
  const title = t(`status.${next}`)
  return (
    <CommandDialog
      title={title}
      operation="CIF_UPDATE"
      intent={intent}
      submit={open.length === 0 ? title : undefined}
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
      payload={() => ({ cifNo: file.cifNo, status: next })}
      onClose={onClose}
      onPosted={() => say({ text: t(`status.${next}.done`), tone: 'ok' })}
    />
  )
}
