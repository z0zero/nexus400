import { useState } from 'react'
import type { PageProps } from '@/app/area'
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
import { concerns } from '@/pages/accounts/rules'
import { sourceProblem } from '@/pages/deposits/rules'
import { AccessNote, useAccess } from '@/ui/Access'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { EditDialog, StatusDialog } from './CustomerDialogs'
import { Activity, Relationship } from './Relationship'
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

function useMessage(file: CustomerDetail | undefined, businessDate: string | undefined): Message | undefined {
  const t = useT(customers)
  const { can } = useSession()
  const { query } = useLocation()
  if (!file) return undefined
  // The address alone proves nothing, so the file has to be as new as it claims.
  if (query.has('registered') && file.openedOn === businessDate && file.accountCount === 0) return { text: t('file.registered', { name: file.name, cif: file.cifNo }), tone: 'ok' }
  if (file.status !== 'ACTIVE') return { text: t('file.inactive'), tone: 'wait' }
  if (file.accountCount === 0) return { text: t('file.noAccount', { name: file.name }) }
  return { text: t(can('transfer:post') ? 'file.message' : 'file.look', { name: file.name, count: file.accountCount }) }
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
  const source = accounts.find((account) => sourceProblem(account) === undefined)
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
        {/* A loan application names the customer, but none of the accounts. */}
        <OpenRequests concerning={({ operation, summary }) => concerns(summary, [file.cifNo, ...accounts.map(({ accountNo }) => accountNo)]) || (operation === 'LOAN_ORIGINATE' && summary.includes(file.name))} />
        <Activity accounts={accounts} />
        <Section title={t('profile')} actions={access.allowed && <Button onClick={() => setDialog('EDIT')}>{t('edit')}</Button>}>
          <Facts
            items={[
              { label: t('profile.type'), value: name('customerType', file.type) },
              { label: t('profile.risk'), value: name('risk', file.riskRating) },
              { label: t('profile.opened'), value: formatDate(file.openedOn, language) },
              { label: t('profile.email'), value: <Address email={file.email} /> },
              { label: t('profile.phone'), value: file.phone },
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
  const accounts = useRead('customers/{cifNo}/accounts', { cifNo, size: 200 })
  const day = useRead('system/business-day', {})
  const file = query.data
  usePageMessage(useMessage(file, day.data?.businessDate))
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
            {({ items }) => <Sections file={customer} accounts={items} />}
          </Ready>
        )}
      </Ready>
    </Page>
  )
}
