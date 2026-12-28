import { offlineStore } from '@/app/offline'
import { ResetSandbox } from '@/app/ResetSandbox'
import type { StorageState } from '@/data/client'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { start } from '@/i18n/start.id'
import { useNames } from '@/i18n/useNames'
import { focusTitle } from '@/lib/arrival'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { createStore, useStore } from '@/lib/store'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { commit, finishedAt, observed, passed, versions } from '../../../../evidence/reference/parity.json'
import { TOUR_IDS, tourStore } from './progress'
import styles from './Tours.module.css'
import { measuresOf, timeOf } from './time'
import { useStart } from './useStart'

/** The four ways into the bank, with the time each one takes. */
function Paths() {
  const t = useT(start)
  const language = useLanguage()
  const of = useStart()
  return (
    <ul className={styles.paths}>
      {TOUR_IDS.map((tour) => {
        const { status, busy, begin, resume } = of(tour)
        const { minutes } = timeOf(measuresOf(tour), language)
        return (
          <li key={tour}>
            <div>
              <h3>{t(tour)}</h3>
              <p className={styles.whom}>{t(`${tour}.for`)}</p>
            </div>
            <p className={styles.work}>{t(`${tour}.do`)}</p>
            <p className={styles.time}>{t('time', { minutes })}</p>
            <ButtonRow>
              <Button busy={busy} aria-label={`${t(status === 'OPEN' ? 'resume' : status === 'FINISHED' ? 'again' : 'start')}: ${t(tour)}`} onClick={() => void (status === 'OPEN' ? resume() : begin())}>
                {t(status === 'OPEN' ? 'resume' : status === 'FINISHED' ? 'again' : 'start')}
              </Button>
              <LinkButton to={`/tours/${tour}`} look="quiet">
                <span aria-hidden="true">{t('about')}</span>
                <span className="visually-hidden">{`${t('about')}: ${t(tour)}`}</span>
              </LinkButton>
            </ButtonRow>
          </li>
        )
      })}
    </ul>
  )
}

/** Three engines and three different things to say about them. The figures come from the committed run, not from this page. */
function Engines() {
  const t = useT(start)
  const language = useLanguage()
  const { mode } = useSession()
  const recorded = { matching: observed.matching, scenarios: Object.keys(observed.scenarios).length }
  const run = { date: formatDate(finishedAt.slice(0, 10), language), commit: commit.slice(0, 7), database: versions.database, java: /\d+(\.\d+)*/.exec(versions.java)?.[0] ?? versions.java }
  return (
    <ul className={styles.engines}>
      <li>
        <ProvenanceTag mode="SIMULATION" />
        <div>
          <p className={styles.state}>{t(mode === 'REFERENCE' ? 'engine.SIMULATION.other' : 'engine.SIMULATION')}</p>
          <p>{t('engine.SIMULATION.body')}</p>
        </div>
      </li>
      <li>
        <ProvenanceTag mode="REFERENCE" />
        <div>
          <p className={styles.state}>{t(mode === 'REFERENCE' ? 'engine.REFERENCE.now' : 'engine.REFERENCE')}</p>
          {passed && <p>{t('engine.REFERENCE.body', recorded)}</p>}
          <p className={styles.run}>{t('engine.REFERENCE.run', run)}</p>
        </div>
      </li>
      <li>
        <ProvenanceTag mode="PENDING" />
        <div>
          <p className={styles.state}>{t('engine.PENDING')}</p>
          <p>{t('engine.PENDING.body')}</p>
        </div>
      </li>
    </ul>
  )
}

const SAVED = createStore<StorageState>('SAVED')

/** Whose bank this is, how long it lasts, and the way back to its first day. */
function Sandbox() {
  const t = useT(start)
  const name = useNames()
  const language = useLanguage()
  const { client } = useBank()
  const { user } = useSession()
  const { data: day } = useRead('system/business-day', {})
  const storage = useStore(client.demo?.storage ?? SAVED)
  const offline = useStore(offlineStore)
  return (
    <>
      <Facts
        items={[
          { label: name('day', day?.state ?? 'OPEN'), value: day ? formatDate(day.businessDate, language) : '' },
          { label: t('sandbox.user'), value: user && `${user.name}, ${name('role', user.role)}` },
          { label: t('sandbox.kept'), value: t(storage === 'NEARLY_FULL' ? 'sandbox.kept.SAVED' : `sandbox.kept.${storage}`) },
          ...(offline ? [{ label: t('sandbox.offline'), value: t('sandbox.offline.READY') }] : []),
        ]}
      />
      <p className={styles.note}>{t('sandbox.body')}</p>
      <ResetSandbox onDone={() => focusTitle()} />
    </>
  )
}

/** The first page of a visit: what this is, what is simulated and where to begin. */
export default function StartPage() {
  const t = useT(start)
  const { client } = useBank()
  const demo = client.demo !== undefined
  const progress = useStore(tourStore)
  const controls = useStart()('quick')
  const { open, busy } = controls
  usePageMessage({ text: t(!open ? 'message' : progress?.status === 'PAUSED' ? 'message.paused' : 'message.running') })
  usePrimaryAction(!demo ? undefined : open ? { label: t('resume.tour', { tour: t(open) }), run: () => void controls.resume(), busy } : { label: t('start.tour'), run: () => void controls.begin(), busy })
  return (
    <Page title={t('title')} code="NXTOU01" sub={t('sub')}>
      <Sheet>
        <Section title={t('what')}>
          <div className={styles.what}>
            <p className={styles.statement}>{t('what.bank')}</p>
            <p>{t(demo ? 'what.data' : 'what.server')}</p>
          </div>
        </Section>
        <Section title={t('where')} note={demo && t('where.note')} flush={demo}>
          {demo && <Paths />}
          <div className={demo ? styles.alone : undefined}>
            <div>
              <h3>{t('where.alone')}</h3>
              <p>{t(demo ? 'where.alone.body' : 'where.server.body')}</p>
            </div>
            <LinkButton to="/">{t('where.daySheet')}</LinkButton>
          </div>
        </Section>
        <Section title={t('engines')} note={t('engines.note')}>
          <Engines />
        </Section>
        {demo && (
          <Section title={t('sandbox')} note={t('sandbox.note')}>
            <Sandbox />
          </Section>
        )}
      </Sheet>
    </Page>
  )
}
