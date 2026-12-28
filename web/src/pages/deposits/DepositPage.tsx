import { useState } from 'react'
import type { PageProps } from '@/app/area'
import { nextBusinessDay } from '@/data/calendar'
import type { Account, DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { daysBetween } from '@/lib/dates'
import { useLanguage, useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { add, formatDecimal, formatMoney, formatMoneyWithSymbol, isZero } from '@/lib/money'
import { useLocation } from '@/lib/router'
import { OpenRequests } from '@/pages/accounts/OpenRequests'
import { JournalTable } from '@/pages/journal/JournalTable'
import { AccessNote, useAccess, type Access } from '@/ui/Access'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { DayScale } from '@/ui/DayScale'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Position } from '@/ui/Position'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { BreakDialog, InstructionDialog } from './DepositDialogs'
import { maturityLines, outcomeOf, postsOn, type DepositDetail, type Yield } from './rules'
import { useWhen } from './useWhen'
import styles from './Deposits.module.css'

type Service = 'INSTRUCTION' | 'BREAK'

interface RunningProps {
  deposit: DepositDetail
  linked: Account
  projection: Yield
  /** The date the interest is earned up to. */
  earnedTo: string
  access: Access
  serve: (service: Service) => void
}

/** The running term: what it will be worth, what it has earned, and what happens on the day it matures. */
function Running({ deposit, linked, projection, earnedTo, access, serve }: RunningProps) {
  const t = useT(deposits)
  const language = useLanguage()
  const date = (value: string) => formatDate(value, language)
  const symbol = (value: string) => formatMoneyWithSymbol(value, 'IDR')
  const { principal, startDate, maturityDate, instruction } = deposit
  const days = daysBetween(startDate, maturityDate)
  const done = Math.min(Math.max(daysBetween(startDate, earnedTo), 0), days)
  const { paid, next } = outcomeOf(deposit, instruction, projection)
  return (
    <>
      <Section title={t('maturityValue')} note={t('maturityValue.note', { date: date(maturityDate) })}>
        <Position
          currency="IDR"
          terms={[
            { label: t('principal'), value: principal },
            { label: t('interest'), value: projection.gross, sign: '+' },
            { label: t('tax'), value: projection.tax, sign: '\u2212' },
          ]}
          total={{ label: t('value'), value: add(principal, projection.net) }}
        />
      </Section>
      <Section title={t('progress')} note={t('progress.note', { done, days: t('days', { days }) })}>
        <div className={styles.stack}>
          <Facts
            items={[
              { label: t('progress.earned', { date: date(earnedTo) }), value: <strong>{formatMoney(deposit.accruedPosted, 'IDR')}</strong> },
              { label: t('progress.exact'), value: formatDecimal(deposit.accruedInterest, 6) },
              { label: t('progress.last'), value: formatMoney(projection.gross, 'IDR') },
              { label: t('rate'), value: t('ratePerYear', { rate: formatDecimal(deposit.rate, 2) }) },
            ]}
          />
          <DayScale
            label={t('progress.scale')}
            day={done}
            stops={[
              { day: 0, title: t('start'), detail: date(startDate) },
              { day: days, title: t('maturity'), detail: date(maturityDate) },
            ]}
          />
        </div>
      </Section>
      <Section title={t('atMaturity')} note={t(`instruction.${instruction}`)} actions={access.allowed && <Button aria-label={t('instruction.change')} onClick={() => serve('INSTRUCTION')}>{t('instruction.short')}</Button>} flush>
        <div className={styles.facts}>
          <div className={styles.stack}>
            <p>{t(`instruction.${instruction}.what`)}</p>
            <Facts
              items={[
                { label: t('maturity.posts'), value: postsOn(maturityDate) === maturityDate ? t('maturity.posts.same') : t('maturity.posts.later', { date: date(postsOn(maturityDate)) }) },
                !isZero(paid) && { label: t('atMaturity.paid'), value: <strong>{formatMoney(paid, 'IDR')}</strong> },
                next && { label: t('atMaturity.nextPrincipal'), value: <strong>{formatMoney(next.principal, 'IDR')}</strong> },
                next && { label: t('atMaturity.nextRate'), value: t('atMaturity.nextRate.value', { rate: formatDecimal(next.rate, 2) }) },
                next && { label: t('atMaturity.nextMaturity'), value: date(next.maturityDate) },
              ]}
            />
          </div>
        </div>
        <div className={styles.effect}>
          <PreviewEntries title={t('atMaturity.entries')} lines={maturityLines({ deposit, linked }, instruction, projection)} />
        </div>
      </Section>
      {access.allowed && (
        <Section title={t('break.section')} note={t('break.section.note')}>
          <div className={styles.stack}>
            <p>{t('break.why', { principal: symbol(principal), interest: symbol(deposit.accruedPosted), date: date(postsOn(maturityDate)), net: symbol(projection.net) })}</p>
            <ButtonRow>
              <Button onClick={() => serve('BREAK')}>{t('break')}</Button>
            </ButtonRow>
          </div>
        </Section>
      )}
    </>
  )
}

function Terms({ deposit, linked, ended }: { deposit: DepositDetail; linked: Account; ended: boolean }) {
  const t = useT(deposits)
  const name = useNames()
  const language = useLanguage()
  const { can } = useSession()
  return (
    <Section title={t('terms.section')}>
      <Facts
        items={[
          { label: t('terms.customer'), value: can('cif:read') ? <a href={`#/customers/${deposit.cifNo}`}>{deposit.customerName}</a> : deposit.customerName },
          { label: t('terms.linked'), value: <Identifier value={linked.accountNo} to={`/accounts/${linked.accountNo}`} /> },
          { label: t('terms.product'), value: name('product', deposit.productCode) },
          { label: t('terms.branch'), value: name('branch', deposit.branch) },
          // An active deposit shows these three above, where they explain its value.
          ...(ended
            ? [
                { label: t('col.principal'), value: formatMoney(deposit.principal, 'IDR') },
                { label: t('start'), value: formatDate(deposit.startDate, language) },
                { label: t('maturity'), value: formatDate(deposit.maturityDate, language) },
              ]
            : []),
          { label: t('terms.rollovers'), value: deposit.rolloverCount > 0 ? String(deposit.rolloverCount) : t('terms.rollovers.none') },
        ]}
      />
    </Section>
  )
}

function Sections({ deposit, linked, day }: { deposit: DepositDetail; linked: Account; day: DataOf<'system/business-day'> }) {
  const t = useT(deposits)
  const language = useLanguage()
  const when = useWhen(day.businessDate)
  const { can } = useSession()
  const { query } = useLocation()
  const { accountNo, status } = deposit
  const access = useAccess('deposit:write', deposit.branch)
  const [service, setService] = useState<Service>()
  const journals = useRead('journals', { accountNo, size: 50 }, { when: can('journal:read') })
  const rows = journals.data?.items ?? []
  const active = status === 'ACTIVE' && deposit.projection !== null
  // The end of day adds the interest up to the next business day, weekends included.
  const earnedTo = day.state === 'CLOSED' ? nextBusinessDay(day.businessDate) : day.businessDate
  // The reference in the address is only believed when this deposit really carries it.
  const placed = rows.find(({ reference, txnCode }) => txnCode === 'TDO' && reference === query.get('reference'))?.reference
  usePageMessage(
    placed
      ? { text: t('message.placed', { reference: placed }), tone: 'ok' }
      : { text: status === 'ACTIVE' ? t('message.active', { date: formatDate(deposit.maturityDate, language), when: when(deposit.maturityDate), instruction: t(`instruction.${deposit.instruction}`) }) : t(`message.${status}`) },
  )
  useKeys(
    active && access.allowed
      ? [
          { key: 'F6', label: t('instruction.change'), run: () => setService('INSTRUCTION') },
          { key: 'F8', label: t('break'), run: () => setService('BREAK') },
        ]
      : [],
  )
  const close = () => setService(undefined)
  return (
    <>
      <Sheet>
        {active && deposit.projection && <Running deposit={deposit} linked={linked} projection={yieldFrom(deposit.projection)} earnedTo={earnedTo} access={access} serve={setService} />}
        {status === 'ACTIVE' && <OpenRequests numbers={[accountNo]} />}
        <Terms deposit={deposit} linked={linked} ended={!active} />
        {can('journal:read') && (
          <Section title={t('journals')} note={journals.data && t('journals.count', { count: journals.data.total })} flush={rows.length > 0}>
            <Ready query={journals}>{() => (rows.length > 0 ? <JournalTable rows={rows} /> : <p>{t('journals.none')}</p>)}</Ready>
            {deposit.instruction !== 'ROLLOVER_ALL' && deposit.rolloverCount > 0 && <p className={styles.cut}>{t('journals.linked')}</p>}
          </Section>
        )}
        {active && !access.allowed && (
          <Section title={t('services')} note={t('services.note')}>
            <AccessNote access={access} />
          </Section>
        )}
      </Sheet>
      {service === 'INSTRUCTION' && deposit.projection && <InstructionDialog deposit={deposit} projection={yieldFrom(deposit.projection)} onClose={close} />}
      {service === 'BREAK' && deposit.projection && <BreakDialog deposit={deposit} projection={yieldFrom(deposit.projection)} linked={linked} onClose={close} />}
    </>
  )
}

/** The bank calculates the projection. This only takes its names over. */
const yieldFrom = ({ grossInterest, tax, netInterest }: NonNullable<DepositDetail['projection']>): Yield => ({ gross: grossInterest, tax, net: netInterest })

function WithLinked({ deposit }: { deposit: DepositDetail }) {
  const linked = useRead('accounts/{accountNo}', { accountNo: deposit.linkedAccountNo })
  const day = useRead('system/business-day', {})
  return <Ready query={linked}>{(account) => <Ready query={day}>{(today) => <Sections deposit={deposit} linked={account} day={today} />}</Ready>}</Ready>
}

export default function DepositPage({ params }: PageProps) {
  const accountNo = (params.accountNo ?? '').replaceAll('-', '')
  const t = useT(deposits)
  const name = useNames()
  const query = useRead('term-deposits/{accountNo}', { accountNo })
  const deposit = query.data
  return (
    <Page
      title={t('deposit', { number: formatAccountNo(accountNo) })}
      code="NXTDP03"
      sub={
        deposit && (
          <span className={styles.sub}>
            {t('deposit.sub', { customer: deposit.customerName, product: name('product', deposit.productCode), branch: name('branch', deposit.branch) })}
            <StatusWord code={deposit.status === 'ACTIVE' ? 'ACTIVE' : 'CLOSED'} word={deposit.status === 'ACTIVE' ? undefined : t(`status.${deposit.status}`)} />
          </span>
        )
      }
      tools={deposit && <LinkButton to={`/accounts/${accountNo}`}>{t('deposit.account')}</LinkButton>}
    >
      <Ready
        query={query}
        permission="account:read"
        missing={
          <Sheet>
            <EmptyState title={t('deposit.missing', { number: formatAccountNo(accountNo) })} action={<LinkButton to="/deposits">{t('deposit.find')}</LinkButton>}>
              {t('deposit.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {(found) => <WithLinked deposit={found} />}
      </Ready>
    </Page>
  )
}
