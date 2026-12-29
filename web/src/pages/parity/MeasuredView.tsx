import { useState, type ReactNode } from 'react'
import { useLanguage, useT } from '@/i18n/core'
import { names } from '@/i18n/names.id'
import { parity } from '@/i18n/parity.id'
import { formatDate } from '@/lib/format'
import { formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pick } from '@/ui/Pick'
import { Section } from '@/ui/Sheet'
import { EmptyState } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { TwoLines } from '@/ui/TwoLines'
import { Command } from './Command'
import type { Benchmark, Check, Contention, DataProfile, Document, Evidence, EvidenceFile, Level, Recovery, TestRun } from './evidence'
import { Outcome, type Result } from './Outcome'
import styles from './Parity.module.css'
import { count, measured, Recorded, RecordDialog, RecordedUnder, Source } from './Record'

type Found<Kind> = EvidenceFile & { document: Document & Kind }

function find<Kind>(evidence: Evidence, path: string): Found<Kind> | undefined {
  const file = evidence.files.find(({ entry }) => entry.path === `evidence/${path}.json`)
  return file?.document ? (file as Found<Kind>) : undefined
}

/** What a check read, by the start of its name in the file. */
const readingOf = (checks: readonly Check[], start: string): unknown => checks.find(({ check }) => check.startsWith(start))?.actual
const numberOf = (value: unknown): string => (typeof value === 'number' ? count(value) : '–')

/** A measurement that nobody has recorded says so and says how. */
function NotRecorded({ command }: { command: string }) {
  const t = useT(parity)
  return (
    <EmptyState title={t('missing')} action={<Command text={command} />}>
      {t('missing.body')}
    </EmptyState>
  )
}

/** The checks of a file, as the file words them. */
function Checks({ name, checks }: { name: string; checks: readonly Check[] }) {
  const t = useT(parity)
  const [open, setOpen] = useState(false)
  const passed = checks.filter((check) => check.passed).length
  const text = (value: unknown) => <span className={styles.digest}>{typeof value === 'string' ? value : JSON.stringify(value)}</span>
  const columns: readonly Column<Check>[] = [
    { id: 'check', header: t('checks.check'), slot: 'primary', width: '46%', cell: ({ check }) => <span lang="en">{check}</span> },
    { id: 'expected', header: t('expected'), width: '20%', cell: ({ expected }) => text(expected) },
    { id: 'actual', header: t('actual'), slot: 'meta', width: '20%', cell: ({ actual }) => text(actual) },
    { id: 'result', header: t('result'), slot: 'status', cell: (check) => <Outcome result={check.passed ? 'PASSED' : 'FAILED'} /> },
  ]
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('checks.show')}</Button>
      <StatusWord code={passed === checks.length ? 'PASS' : 'FAIL'} word={t('checks', { passed, count: checks.length })} />
      {open && (
        <Dialog title={t('checks.title', { name })} size="wide" flush onClose={() => setOpen(false)}>
          <p className={styles.quoted}>{t('checks.quoted')}</p>
          <LedgerTable caption={t('checks.title', { name })} columns={columns} rows={checks} rowKey={({ check }) => check} rowName={({ check }) => check} />
        </Dialog>
      )}
    </>
  )
}

interface MeasurementProps<Kind> {
  title: string
  note: string
  file: Found<Kind> | undefined
  command: string
  limits: (document: Document & Kind) => readonly string[]
  children: (document: Document & Kind) => ReactNode
}

function Measurement<Kind extends { checks: readonly Check[] }>({ title, note, file, command, limits, children }: MeasurementProps<Kind>) {
  return (
    <Section title={title} note={note} flush={file !== undefined}>
      {file ? (
        <>
          {children(file.document)}
          <Source name={title} file={file} limits={limits(file.document)} actions={<Checks name={title} checks={file.document.checks} />} />
        </>
      ) : (
        <NotRecorded command={command} />
      )}
    </Section>
  )
}

const INTERRUPTIONS = ['database-stop', 'server-kill'] as const
type InterruptionName = (typeof INTERRUPTIONS)[number]

function Interruptions({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const language = useLanguage()
  const name = useT(names)
  return (
    <Measurement title={t('recovery')} note={t('recovery.note')} file={find<Recovery>(evidence, 'reference/recovery')} command="python3 tools/evidence/recovery.py" limits={() => [t('recovery.limits')]}>
      {({ observed, checks }) => {
        const columns: readonly Column<InterruptionName>[] = [
          { id: 'what', header: t('recovery.what'), slot: 'primary', cell: (what) => <span className={styles.wide}>{t(`recovery.${what}`)}</span> },
          { id: 'transfers', header: t('recovery.transfers'), align: 'end', cell: (what) => count(observed[what].transfers) },
          { id: 'repeated', header: t('recovery.repeated'), align: 'end', cell: (what) => count(observed[what].repeatedByTheClient) },
          { id: 'journals', header: t('recovery.journals'), align: 'end', cell: (what) => numberOf(readingOf(checks, `${what}: journals of the requests`)) },
          { id: 'twice', header: t('recovery.twice'), align: 'end', cell: (what) => numberOf(readingOf(checks, `request keys with two journals of one kind after ${what}`)) },
          { id: 'wrong', header: t('recovery.wrong'), align: 'end', cell: (what) => numberOf(readingOf(checks, `${what}: accounts with another balance`)) },
        ]
        const same = readingOf(checks, 'batches killed inside a step') === true
        return (
          <>
            <p className={styles.lead}>{t('recovery.body', { clients: observed['server-kill'].clients })}</p>
            <LedgerTable caption={t('table', { name: t('recovery') })} columns={columns} rows={INTERRUPTIONS} rowKey={(what) => what} rowName={(what) => t(`recovery.${what}`)} tabular />
            <div className={styles.batches}>
              <h3>{t('recovery.batches')}</h3>
              <ul>
                {observed.batches.batches.map((batch) => {
                  const [kind = '', date = ''] = batch.split(' ')
                  return (
                    <li key={batch}>
                      {name(`batch.${kind}` as 'batch.EOD')}, {formatDate(date, language)}
                    </li>
                  )
                })}
              </ul>
              <StatusWord code={same ? 'PASS' : 'FAIL'} word={t(same ? 'recovery.batches.same' : 'recovery.batches.other')} />
            </div>
          </>
        )
      }}
    </Measurement>
  )
}

interface Rush {
  name: string
  requests: number
  answers: Readonly<Record<string, number>>
  stored?: number
  journals: unknown
  before: Decimal
  after: Decimal
}

function Simultaneous({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  return (
    <Measurement title={t('contention')} note={t('contention.note')} file={find<Contention>(evidence, 'reference/contention')} command="python3 tools/evidence/contention.py" limits={() => [t('contention.limits')]}>
      {({ observed, checks }) => {
        // "100 withdrawals of 100000 from a balance of 1000000"
        const withdrawals = checks.find(({ check }) => /^\d+ withdrawals of \d+/.test(check))
        const amount = /withdrawals of (\d+)/.exec(withdrawals?.check ?? '')?.[1] ?? '0'
        // The file reads the balance after each of the two tests.
        const [first, second] = checks.filter(({ check }) => check === 'balance after them').map(({ actual }) => String(actual))
        const rows: readonly Rush[] = [
          {
            name: t('contention.withdrawals', { amount: formatMoneyWithSymbol(amount, 'IDR') }),
            requests: observed.withdrawals.inFlightTogether,
            answers: withdrawals?.actual as Rush['answers'],
            journals: readingOf(checks, 'withdrawals in the journal'),
            before: String(readingOf(checks, 'balance before the withdrawals')),
            after: first ?? '',
          },
          {
            name: t('contention.identical'),
            requests: observed.identicalRequests.inFlightTogether,
            answers: checks.find(({ check }) => /^\d+ identical requests$/.test(check))?.actual as Rush['answers'],
            stored: readingOf(checks, 'answers that say they repeat') as number,
            journals: readingOf(checks, 'journals with this key'),
            before: String(readingOf(checks, 'balance before the identical')),
            after: second ?? '',
          },
        ]
        const columns: readonly Column<Rush>[] = [
          { id: 'what', header: t('contention.what'), slot: 'primary', cell: ({ name }) => <span className={styles.wide}>{name}</span> },
          { id: 'requests', header: t('contention.requests'), align: 'end', cell: ({ requests }) => count(requests) },
          { id: 'posted', header: t('contention.posted'), align: 'end', cell: ({ answers }) => count(answers?.POSTED ?? 0) },
          { id: 'stored', header: t('contention.stored'), align: 'end', cell: ({ stored }) => (stored === undefined ? '–' : count(stored)) },
          { id: 'refused', header: t('contention.refused'), align: 'end', cell: ({ answers }) => count(answers?.INSUFFICIENT_FUNDS ?? 0) },
          { id: 'journals', header: t('contention.journals'), align: 'end', cell: ({ journals }) => numberOf(journals) },
          { id: 'before', header: t('contention.before'), align: 'end', cell: ({ before }) => <Money value={before} currency="IDR" /> },
          { id: 'after', header: t('contention.after'), align: 'end', cell: ({ after }) => <Money value={after} currency="IDR" /> },
        ]
        return <LedgerTable caption={t('table', { name: t('contention') })} columns={columns} rows={rows} rowKey={({ name }) => name} rowName={({ name }) => name} tabular />
      }}
    </Measurement>
  )
}

function Speed({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const accounts = ({ accounts: way }: Level) => t(way === 'spread' ? 'benchmark.accounts.spread' : 'benchmark.accounts.one')
  const time = (which: keyof Level['milliseconds']): Column<Level> => ({ id: which, header: t(`benchmark.${which}`), align: 'end', cell: ({ milliseconds }) => measured(milliseconds[which], 1) })
  const columns: readonly Column<Level>[] = [
    { id: 'clients', header: t('benchmark.clients'), slot: 'primary', align: 'end', cell: ({ clients }) => count(clients) },
    { id: 'accounts', header: t('benchmark.accounts'), cell: accounts },
    { id: 'perSecond', header: t('benchmark.perSecond'), align: 'end', cell: ({ postedPerSecond }) => <strong>{measured(postedPerSecond, 1)}</strong> },
    { id: 'posted', header: t('benchmark.posted'), align: 'end', cell: ({ posted }) => count(posted) },
    time('p50'),
    time('p95'),
    time('p99'),
    time('max'),
  ]
  const limits = ({ observed }: Benchmark) => [
    t('benchmark.limits.busy', { share: measured(Math.round(observed.processorsBusyBeforeTheRun * 1000) / 10, 1) }),
    t('benchmark.limits.shared'),
    t('benchmark.limits.loop'),
    t('benchmark.limits.scope'),
  ]
  return (
    <Measurement title={t('benchmark')} note={t('benchmark.note')} file={find<Benchmark>(evidence, 'reference/benchmark-transfers')} command="python3 tools/evidence/benchmark.py" limits={limits}>
      {({ observed }) => (
        <>
          <p className={styles.lead}>{t('benchmark.body', { seconds: observed.levels[0]!.seconds, warmUp: observed.warmUpSeconds, accounts: observed.fundedAccounts })}</p>
          <LedgerTable caption={t('table', { name: t('benchmark') })} columns={columns} rows={observed.levels} rowKey={({ clients, accounts: way }) => `${clients} ${way}`} rowName={(level) => `${level.clients}, ${accounts(level)}`} tabular />
        </>
      )}
    </Measurement>
  )
}

interface Listed<Kind, Name extends string> {
  name: Name
  file: Found<Kind> | undefined
}

/** Rows that each have a file of their own. A row opens how its file was recorded, or how to record it. */
function useFiles<Kind, Name extends string>(evidence: Evidence, folder: string, list: readonly Name[]): readonly Listed<Kind, Name>[] {
  return list.map((name) => ({ name, file: find<Kind>(evidence, `${folder}/${name}`) }))
}

function FileDialog({ title, file, command, limits, onClose }: { title: string; file: Found<unknown> | undefined; command: string; limits: readonly string[]; onClose: () => void }) {
  const t = useT(parity)
  if (file) return <RecordDialog name={title} file={file} limits={limits} onClose={onClose} />
  return (
    <Dialog title={t('record.of', { name: title })} onClose={onClose}>
      <p className={styles.quoted}>{t('data.missing')}</p>
      <Command text={command} />
    </Dialog>
  )
}

const seconds = (value: number) => measured(Math.round(value * 100) / 100, 2)
const PROFILES = ['demo', 'small', 'medium', 'large', 'stress'] as const
/** Stress has no size of its own. This one is suggested while nothing is recorded. */
const STRESS = ' --customers=20000 --accounts=30000 --transactions=300000'

function Banks({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const [shown, setShown] = useState<Listed<DataProfile, (typeof PROFILES)[number]>>()
  const rows = useFiles<DataProfile, (typeof PROFILES)[number]>(evidence, 'data', PROFILES)
  type Row = (typeof rows)[number]
  const figure = (id: string, header: string, value: (document: DataProfile) => string): Column<Row> => ({ id, header, align: 'end', cell: ({ file }) => (file ? value(file.document) : '–') })
  const columns: readonly Column<Row>[] = [
    {
      id: 'profile',
      header: t('data.profile'),
      slot: 'primary',
      cell: (row) => (
        <div className={styles.whole}>
          <RecordedUnder of={row.file?.document}>
            <Pick onClick={() => setShown(row)}>{t(`data.${row.name}`)}</Pick>
          </RecordedUnder>
          {!row.file && <Outcome result="none" />}
        </div>
      ),
    },
    figure('customers', t('data.customers'), ({ size }) => count(size.customers)),
    figure('accounts', t('data.accounts'), ({ size }) => count(size.accounts)),
    figure('transactions', t('data.transactions'), ({ size }) => count(size.transactions)),
    figure('rows', t('data.rows'), ({ measured: { rows: all } }) => count(all)),
    figure('generate', t('data.generate'), ({ measured: all }) => seconds(all['generate first'].seconds)),
    figure('load', t('data.load'), ({ measured: { load } }) => seconds(Object.values(load.seconds).reduce((sum, value) => sum + value, 0))),
    figure('reconcile', t('data.reconcile'), ({ measured: { reconcileSeconds } }) => seconds(Math.max(...reconcileSeconds))),
    figure('size', t('data.size'), ({ measured: { load } }) => count(Math.round(load.databaseBytes / 2 ** 20))),
  ]
  return (
    <Section title={t('data')} note={t('data.note')} flush>
      <LedgerTable caption={t('table', { name: t('data') })} columns={columns} rows={rows} rowKey={({ name }) => name} rowName={({ name }) => t(`data.${name}`)} onOpen={setShown} tabular />
      <p className={styles.below}>{t('data.limits')}</p>
      {shown && <FileDialog title={`${t('data')}, ${t(`data.${shown.name}`)}`} file={shown.file} command={`node tools/evidence/data.mjs ${shown.name}${shown.name === 'stress' ? STRESS : ''}`} limits={[t('data.limits')]} onClose={() => setShown(undefined)} />}
    </Section>
  )
}

const SUITES = ['web', 'browser', 'web-server', 'site', 'server', 'oracle', 'data', 'rpg-checker', 'rpg-stand-in', 'parity'] as const
type Suite = (typeof SUITES)[number]

function Tests({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const [shown, setShown] = useState<Listed<TestRun, Suite>>()
  const rows = useFiles<TestRun, Suite>(evidence, 'tests', SUITES)
  type Row = (typeof rows)[number]
  const figure = (id: 'passed' | 'failed' | 'skipped'): Column<Row> => ({ id, header: t(`tests.${id}`), align: 'end', cell: ({ file }) => (file ? count(file.document.counts[id]) : '–') })
  const columns: readonly Column<Row>[] = [
    { id: 'suite', header: t('tests.suite'), slot: 'primary', width: '30%', cell: (row) => <Pick onClick={() => setShown(row)}>{t(`tests.${row.name}`)}</Pick> },
    { id: 'result', header: t('result'), slot: 'status', width: '16%', cell: ({ file }) => <Outcome result={!file ? 'none' : file.document.passed ? 'PASSED' : 'FAILED'} /> },
    { ...figure('passed'), slot: 'amount' },
    figure('failed'),
    figure('skipped'),
    { id: 'recorded', header: t('recorded'), slot: 'meta', width: '25%', cell: ({ file }) => file && <Recorded of={file.document} /> },
  ]
  return (
    <Section title={t('tests')} note={t('tests.note')} flush>
      <LedgerTable caption={t('tests')} columns={columns} rows={rows} rowKey={({ name }) => name} rowName={({ name }) => t(`tests.${name}`)} onOpen={setShown} />
      <p className={styles.below}>{t('tests.limits')}</p>
      {shown && <FileDialog title={t(`tests.${shown.name}`)} file={shown.file} command={`node tools/evidence/tests.mjs ${shown.name}`} limits={[t('tests.limits')]} onClose={() => setShown(undefined)} />}
    </Section>
  )
}

const KNOWN = [/^evidence\/parity\//, /^evidence\/reference\/(recovery|contention|benchmark-transfers)\.json$/, new RegExp(`^evidence/data/(${PROFILES.join('|')})\\.json$`), new RegExp(`^evidence/tests/(${SUITES.join('|')})\\.json$`)]

/** Files that other tools add. They are shown with what every file says about itself, so nothing committed stays unseen. */
function Others({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const [shown, setShown] = useState<Found<unknown>>()
  const rows = evidence.files.filter((file): file is Found<unknown> => file.document?.finishedAt !== undefined && !KNOWN.some((pattern) => pattern.test(file.entry.path)))
  if (rows.length === 0) return null
  const name = ({ entry }: EvidenceFile) => entry.evidence ?? entry.path
  const columns: readonly Column<Found<unknown>>[] = [
    { id: 'name', header: t('files.path'), slot: 'primary', width: '44%', cell: (file) => <TwoLines second={<span className={styles.digest}>{file.entry.path}</span>}><Pick onClick={() => setShown(file)}>{name(file)}</Pick></TwoLines>, brief: name },
    { id: 'result', header: t('result'), slot: 'status', width: '26%', cell: ({ entry }) => entry.result && <Outcome result={entry.result as Result} /> },
    { id: 'recorded', header: t('recorded'), slot: 'meta', cell: ({ document }) => <Recorded of={document} /> },
  ]
  return (
    <Section title={t('other')} note={t('other.note')} flush>
      <LedgerTable caption={t('other')} columns={columns} rows={rows} rowKey={({ entry }) => entry.path} rowName={name} onOpen={setShown} />
      {shown && <RecordDialog name={name(shown)} file={shown} limits={[]} onClose={() => setShown(undefined)} />}
    </Section>
  )
}

export function MeasuredView({ evidence }: { evidence: Evidence }) {
  return (
    <>
      <Interruptions evidence={evidence} />
      <Simultaneous evidence={evidence} />
      <Speed evidence={evidence} />
      <Banks evidence={evidence} />
      <Tests evidence={evidence} />
      <Others evidence={evidence} />
    </>
  )
}
