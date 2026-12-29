import { useState } from 'react'
import type { PageProps } from '@/app/area'
import { useCollected } from '@/data/collect'
import type { Account, CustomerDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { navigate, useLocation } from '@/lib/router'
import { OpenRequests } from '@/pages/accounts/OpenRequests'
import { AccessNote, useAccess } from '@/ui/Access'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { accountProblem } from '@/ui/posting/checks'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { EditDialog, StatusDialog } from './CustomerDialogs'
import { Activity, readAccounts, Relationship } from './Relationship'
import styles from './Customers.module.css'

/** An address may break after its at sign, and only there. */
function Address({ email }: { email: string }) {
  const at = email.indexOf('@') + 1
  return (
    <>
      {email.slice(0, at)}
      <wbr />
      {email.slice(at)}
    </>
  )
}

/** The account a transfer or a placement can take money from. */
const sourceOf = (accounts: readonly Account[] | undefined) => accounts?.find((account) => accountProblem(account.accountNo, account, 'DEBIT') === undefined)

function useMessage(file: CustomerDetail | undefined, accounts: readonly Account[] | undefined, businessDate: string | undefined): Message | undefined {
  const t = useT(customers)
  const { can } = useSession()
  const { query } = useLocation()
  if (!file) return undefined
  // The address alone proves nothing, so the file has to be as new as it claims.
  if (query.has('registered') && file.openedOn === businessDate && file.accountCount === 0) return { text: t('file.registered', { name: file.name, cif: file.cifNo }), tone: 'ok' }
  if (file.status !== 'ACTIVE') return { text: t('file.inactive'), tone: 'wait' }
  if (file.accountCount === 0) return { text: t('file.noAccount', { name: file.name }) }
  return { text: t(can('transfer:post') && sourceOf(accounts) ? 'file.message' : 'file.look', { name: file.name }) }
}

function Sections({ file, accounts }: { file: CustomerDetail; accounts: readonly Account[] }) {
  const t = useT(customers)
  const name = useNames()
  const language = useLanguage()
  const { can } = useSession()
  const access = useAccess('cif:write', file.branch)
  const [dialog, setDialog] = useState<'EDIT' | 'STATUS'>()
  const active = file.status === 'ACTIVE'
  const opens = can('account:write') && active
  const open = () => navigate(`/accounts/open?cif=${file.cifNo}`)
  usePrimaryAction(opens ? { label: t('openAccount'), run: open } : undefined)
  useKeys(opens ? [{ key: 'F6', label: t('openAccount'), run: open }] : [])
  const source = sourceOf(accounts)
  const close = () => setDialog(undefined)
  return (
    <>
      <Sheet>
        <Relationship
          file={file}
          accounts={accounts}
          openAccount={opens && <Button onClick={open}>{t('openAccount')}</Button>}
          placeDeposit={can('deposit:write') && source && <LinkButton to={`/deposits/new?from=${source.accountNo}`}>{t('deposits.place')}</LinkButton>}
        />
        <OpenRequests numbers={[file.cifNo, ...accounts.map(({ accountNo }) => accountNo)]} />
        <Activity accounts={accounts} />
        <Section title={t('profile')} actions={access.allowed && <Button onClick={() => setDialog('EDIT')}>{t('edit')}</Button>}>
          <Facts
            items={[
              { label: t('profile.type'), value: name('customerType', file.type) },
              { label: t('profile.risk'), value: name('risk', file.riskRating) },
              { label: t('profile.opened'), value: formatDate(file.openedOn, language) },
              { label: t('profile.email'), value: file.email === null ? t('edit.blank') : <Address email={file.email} /> },
              { label: t('profile.phone'), value: file.phone ?? t('edit.blank') },
            ]}
          />
        </Section>
        {access.allowed ? (
          <Section title={t('status')} note={<StatusWord code={file.status} />}>
            <div className={styles.stack}>
              <p>{t(active ? 'status.section' : 'status.section.inactive')}</p>
              <ButtonRow>
                <Button onClick={() => setDialog('STATUS')}>{t(active ? 'status.INACTIVE' : 'status.ACTIVE')}</Button>
              </ButtonRow>
            </div>
          </Section>
        ) : (
          <Section title={t('services')} note={t('services.note')}>
            <AccessNote access={access} />
          </Section>
        )}
      </Sheet>
      {dialog === 'EDIT' && <EditDialog file={file} onClose={close} />}
      {dialog === 'STATUS' && <StatusDialog file={file} accounts={accounts} onClose={close} />}
    </>
  )
}

export default function CustomerPage({ params }: PageProps) {
  const cifNo = params.cifNo ?? ''
  const t = useT(customers)
  const name = useNames()
  const query = useRead('customers/{cifNo}', { cifNo })
  const accounts = useCollected('customer accounts', { cifNo }, readAccounts)
  const day = useRead('system/business-day', {})
  const file = query.data
  usePageMessage(useMessage(file, accounts.data, day.data?.businessDate))
  return (
    <Page
      title={file?.name ?? t('title')}
      code="NXCIF02"
      sub={
        file && (
          <span className={styles.sub}>
            {t('file.sub', { cif: file.cifNo, branch: name('branch', file.branch) })}
            <StatusWord code={file.status} />
          </span>
        )
      }
    >
      <Ready
        query={query}
        permission="cif:read"
        missing={
          <Sheet>
            <EmptyState title={t('file.missing', { cif: cifNo })} action={<LinkButton to="/customers">{t('search.title')}</LinkButton>}>
              {t('file.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {(customer) => (
          <Ready query={accounts} permission="account:read">
            {(all) => <Sections file={customer} accounts={all} />}
          </Ready>
        )}
      </Ready>
    </Page>
  )
}
