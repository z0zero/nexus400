import { readAll } from '@/data/collect'
import { useParameter } from '@/data/parameters'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { formatDate } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { href, navigate } from '@/lib/router'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select, TextInput } from '@/ui/Field'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { StatusWord } from '@/ui/StatusWord'
import { registrationDesk } from './desk'
import { ProfileFields, useNamesakes } from './ProfileFields'
import { profileProblems, RISKS, sameName, tidyName, TYPES } from './rules'
import styles from './Customers.module.css'

const FORM = 'customer'
const SHOWN = 5

/** A new customer file. Files with the same name come first, because a second file of one customer is hard to undo. */
export default function RegisterPage() {
  const t = useT(customers)
  const name = useNames()
  const language = useLanguage()
  const { user } = useSession()
  const branch = user?.branch ?? ''
  const work = useWork({
    desk: registrationDesk(user?.userId ?? ''),
    operation: 'CIF_CREATE',
    tidy: (draft) => ({ ...draft, name: tidyName(draft.name), email: draft.email.trim(), phone: draft.phone.trim() }),
    payload: ({ name: wanted, type, riskRating, email, phone }) => ({ name: wanted, type: TYPES.find((one) => one === type) ?? 'INDIVIDUAL', branch, riskRating: RISKS.find((risk) => risk === riskRating) ?? 'LOW', ...(email && { email }), ...(phone && { phone }) }),
    /** Reads the names again, because a colleague may have opened the same file a minute ago. */
    async check(draft, client) {
      const files = draft.name && !draft.another ? await readAll(client, 'customers', { query: draft.name }) : []
      return profileProblems(draft, { namesake: files.some((file) => sameName(file.name, draft.name)), blankAllowed: true })
    },
    onPosted: ({ result }) => navigate(`/customers/${result?.cifNo ?? ''}?registered=1`),
  })
  const { draft, change, errorOf, readOnly } = work
  const { data: day } = useRead('system/business-day', {})
  const { similar, same } = useNamesakes(draft.name)
  const threshold = useParameter('risk.highRiskCif.idr')
  const policy = usePolicy('CIF_CREATE')
  const riskRating = RISKS.find((risk) => risk === draft.riskRating) ?? 'LOW'
  const type = TYPES.find((one) => one === draft.type) ?? 'INDIVIDUAL'
  const risk = riskRating === 'HIGH' && threshold !== undefined && { label: t('new.risk'), value: t('new.risk.high', { amount: formatMoneyWithSymbol(threshold, 'IDR') }) }
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('new.title')}
      code="NXCIF03"
      sub={t('new.sub')}
      back="/customers"
      prompt={false}
      resting={t('new.message')}
      reviewLabel={t('new.review')}
      review={{
        title: t('new.reviewTitle'),
        post: t('register'),
        policy,
        facts: [
          { label: t('form.name'), value: <strong>{draft.name}</strong> },
          { label: t('profile.type'), value: name('customerType', type) },
          { label: t('branch'), value: `${name('branch', branch)} ${branch}` },
          { label: t('profile.risk'), value: name('risk', riskRating) },
          { label: t('profile.email'), value: draft.email || t('new.invented') },
          { label: t('profile.phone'), value: draft.phone || t('new.invented') },
          risk,
        ],
      }}
      aside={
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
                risk,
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
          <PolicyNote policy={policy} />
        </>
      }
    >
      <ProfileFields
        id={FORM}
        profile={{ name: draft.name, riskRating, email: draft.email, phone: draft.phone }}
        errorOf={errorOf}
        readOnly={readOnly}
        same={same}
        another={draft.another}
        onAnother={(another) => change({ another })}
        onChange={(next) => change('name' in next && next.name !== draft.name ? { ...next, another: false } : next)}
        blank={{ email: t('new.email.hint'), phone: t('new.phone.hint') }}
      >
        <FieldRow id={`${FORM}-type`} label={t('profile.type')} hint={t('new.type.hint')}>
          <Select id={`${FORM}-type`} hinted disabled={readOnly} value={type} onChange={(event) => change({ type: event.target.value })}>
            {TYPES.map((one) => (
              <option key={one} value={one}>
                {name('customerType', one)}
              </option>
            ))}
          </Select>
        </FieldRow>
        <FieldRow id={`${FORM}-branch`} label={t('branch')} hint={t('new.branch.hint')}>
          <TextInput id={`${FORM}-branch`} hinted readOnly value={`${name('branch', branch)} ${branch}`} />
        </FieldRow>
      </ProfileFields>
    </WorkPage>
  )
}
