import { Fragment, useState } from 'react'
import { useParameters, type Parameter } from '@/data/parameters'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { admin } from '@/i18n/admin.id'
import { useLanguage, useT } from '@/i18n/core'
import { formatDateTime } from '@/lib/format'
import { navigate } from '@/lib/router'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { ActAs } from '@/ui/ActAs'
import { Button } from '@/ui/Button'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Section } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { TwoLines } from '@/ui/TwoLines'
import styles from './Admin.module.css'
import { ParameterDialog } from './ParameterDialog'
import { useParameterWords } from './useParameterWords'
import { useRequests, type ParameterRequest } from './useRequests'

function Requests({ requests, parameters }: { requests: readonly ParameterRequest[]; parameters: ReadonlyMap<string, Parameter> }) {
  const t = useT(admin)
  const words = useParameterWords()
  const { users } = useSession()
  const columns: readonly Column<ParameterRequest>[] = [
    { id: 'request', header: t('col.request'), slot: 'metaEnd', cell: (row) => <Identifier value={row.approvalId} to={`/approvals/${row.approvalId}`} /> },
    { id: 'parameter', header: t('col.parameter'), slot: 'primary', cell: (row) => <strong>{words.name(row.key)}</strong> },
    { id: 'maker', header: t('col.maker'), slot: 'meta', cell: (row) => users.find(({ userId }) => userId === row.maker)?.name ?? row.maker },
    { id: 'value', header: t('col.asked'), align: 'end', slot: 'amount', cell: (row) => words.value(row.key, parameters.get(row.key)?.type ?? 'INTEGER', row.value) },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} /> },
  ]
  return (
    <Section title={t('requests')} note={t('requests.note')} flush>
      <LedgerTable caption={t('requests')} columns={columns} rows={requests} rowKey={(row) => row.approvalId} rowName={(row) => row.approvalId} onOpen={(row) => navigate(`/approvals/${row.approvalId}`)} />
    </Section>
  )
}

/** The values that may change while the bank runs. Each change is asked for here and decided by somebody else. */
export function Parameters() {
  const t = useT(admin)
  const words = useParameterWords()
  const language = useLanguage()
  const { can, candidatesFor, users } = useSession()
  const person = (userId: string | null | undefined) => users.find((user) => user.userId === userId)?.name ?? userId ?? ''
  const query = useRead('params/{set}', { set: 'parameters' })
  const parameters = useParameters()
  const requests = useRequests()
  const [changing, setChanging] = useState<Parameter>()
  const mayAsk = can('params:write')
  const waitingFor = (key: string) => requests.find((request) => request.key === key && request.status === 'PENDING')
  const compact = useMedia(COMPACT)
  const columns: readonly Column<Parameter>[] = [
    {
      id: 'parameter',
      header: t('col.parameter'),
      slot: 'primary',
      cell: ({ key, updatedBy, updatedAt }) => (
        <>
          <strong>{words.name(key)}</strong>
          <span className={styles.key}>
            {key.split('.').map((part, index) => (
              <Fragment key={part}>
                {index > 0 && <>.<wbr /></>}
                {part}
              </Fragment>
            ))}
          </span>
          {updatedAt && <span className="help">{t('changed', { name: person(updatedBy), date: formatDateTime(updatedAt, language) })}</span>}
        </>
      ),
    },
    { id: 'effect', header: t('col.effect'), slot: 'meta', cell: (row) => words.effect(row) },
    ...(compact ? [] : [{ id: 'allowed', header: t('col.allowed'), cell: (row: Parameter) => <span className="nowrap">{words.allowed(row)}</span> }]),
    { id: 'value', header: t('col.value'), align: 'end', slot: 'amount', cell: (row) => <TwoLines second={compact && t('value.allowed', { allowed: words.allowed(row) })}><strong>{words.value(row.key, row.type, row.value)}</strong></TwoLines> },
    ...(mayAsk
      ? [
          {
            id: 'change',
            header: t('col.change'),
            slot: 'action' as const,
            cell: (row: Parameter) =>
              waitingFor(row.key) ? (
                <a className="nowrap" href={`#/approvals/${waitingFor(row.key)?.approvalId}`}>
                  {t('waiting')}
                </a>
              ) : (
                <Button className={styles.change} onClick={() => setChanging(row)} aria-label={t('change.of', { name: words.name(row.key) })}>
                  {t('change')}
                </Button>
              ),
          },
        ]
      : []),
  ]
  return (
    <Ready query={query} permission="params:read">
      {() =>
        parameters && (
          <>
            <Section title={t('parameters')} note={t('parameters.note')} flush>
              <LedgerTable caption={t('parameters')} columns={columns} rows={[...parameters.values()]} rowKey={({ key }) => key} rowName={({ key }) => words.name(key)} />
              {!mayAsk && (
                <div className={styles.under}>
                  <p>{t('parameters.read')}</p>
                  <ActAs users={candidatesFor('params:write')} />
                </div>
              )}
            </Section>
            {requests.length > 0 && <Requests requests={requests} parameters={parameters} />}
            {changing && <ParameterDialog parameter={changing} onClose={() => setChanging(undefined)} />}
          </>
        )
      }
    </Ready>
  )
}
