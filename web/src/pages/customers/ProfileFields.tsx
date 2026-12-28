import type { ReactNode } from 'react'
import type { Customer } from '@/data/contract'
import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { href } from '@/lib/router'
import { errorId, FieldRow, Select, TextInput } from '@/ui/Field'
import { RISKS, sameName, tidyName, type Profile, type ProfileField, type Risk } from './rules'
import styles from './Customers.module.css'

const ENOUGH = 3

/** Files whose name contains the typed one. A CIF number typed as a name finds nothing here. */
export function useNamesakes(name: string, except?: string): { similar: readonly Customer[]; same: readonly Customer[] } {
  const text = tidyName(name)
  const { data } = useRead('customers', { query: text, size: 50 }, { when: text.length >= ENOUGH && !/^\d+$/.test(text), keepPrevious: true })
  const similar = text.length >= ENOUGH ? (data?.items.filter(({ cifNo, name: other }) => cifNo !== except && other.toLowerCase().includes(text.toLowerCase())) ?? []) : []
  return { similar, same: similar.filter((file) => sameName(file.name, text)) }
}

interface ProfileFieldsProps {
  /** Start of the ids of the controls. */
  id: string
  profile: Profile
  errorOf: (field: ProfileField) => string | undefined
  readOnly: boolean
  /** Files with exactly this name. The question below the name is asked only then. */
  same: readonly Customer[]
  another: boolean
  onAnother: (another: boolean) => void
  onChange: (next: Partial<Profile>) => void
  /** What happens to a field that stays empty. */
  blank?: { email: string; phone: string }
  /** Fields that only a new file has. */
  children?: ReactNode
}

/** What a customer file says about a person or company, for a new file and for a change. */
export function ProfileFields({ id, profile, errorOf, readOnly, same, another, onAnother, onChange, blank, children }: ProfileFieldsProps) {
  const t = useT(customers)
  const name = useNames()
  const control = (field: 'name' | 'email' | 'phone') => ({
    id: `${id}-${field}`,
    hinted: true,
    invalid: errorOf(field) !== undefined,
    readOnly,
    maxLength: 140,
    value: profile[field],
    onChange: (event: { target: { value: string } }) => onChange({ [field]: event.target.value }),
  })
  return (
    <>
      <FieldRow
        id={`${id}-name`}
        label={t('form.name')}
        error={errorOf('name')}
        hint={
          same.length === 0
            ? t('form.name.hint')
            : same.map(({ cifNo, branch, name: known }) => (
                <span key={cifNo} className={styles.namesake}>
                  {t('form.name.known', { name: known, branch: name('branch', branch) })} <a href={href(`/customers/${cifNo}`)}>{t('form.name.open', { cif: cifNo })}</a>
                </span>
              ))
        }
      >
        <TextInput {...control('name')} />
      </FieldRow>
      {same.length > 0 && (
        <div className={styles.another}>
          <label>
            <input
              id={`${id}-another`}
              type="checkbox"
              checked={another}
              disabled={readOnly}
              aria-invalid={errorOf('another') !== undefined || undefined}
              aria-describedby={errorOf('another') && errorId(`${id}-another`)}
              onChange={(event) => onAnother(event.target.checked)}
            />
            <span>{t('form.another')}</span>
          </label>
          {errorOf('another') && (
            <p id={errorId(`${id}-another`)} className={styles.problem}>
              {errorOf('another')}
            </p>
          )}
        </div>
      )}
      {children}
      <FieldRow id={`${id}-riskRating`} label={t('profile.risk')} hint={t(`form.risk.${profile.riskRating}`)}>
        <Select id={`${id}-riskRating`} hinted disabled={readOnly} value={profile.riskRating} onChange={(event) => onChange({ riskRating: event.target.value as Risk })}>
          {RISKS.map((risk) => (
            <option key={risk} value={risk}>
              {name('risk', risk)}
            </option>
          ))}
        </Select>
      </FieldRow>
      <FieldRow id={`${id}-email`} label={t('profile.email')} optional={blank !== undefined} error={errorOf('email')} hint={blank?.email ?? t('form.email.hint')}>
        <TextInput {...control('email')} inputMode="email" />
      </FieldRow>
      <FieldRow id={`${id}-phone`} label={t('profile.phone')} optional={blank !== undefined} error={errorOf('phone')} hint={blank?.phone ?? t('form.phone.hint')}>
        <TextInput {...control('phone')} inputMode="tel" />
      </FieldRow>
    </>
  )
}
