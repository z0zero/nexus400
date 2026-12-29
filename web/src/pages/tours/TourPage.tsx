import type { PageProps } from '@/app/area'
import { ResetSandbox } from '@/app/ResetSandbox'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { start } from '@/i18n/start.id'
import { focusTitle } from '@/lib/arrival'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { useStore } from '@/lib/store'
import { LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Notice } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { isTourId, TOUR_IDS, tourStore, type Progress, type TourId } from './progress'
import { FIRST_DAY, stepsOf, TELLER } from './steps'
import styles from './Tours.module.css'
import { measuresOf, timeOf } from './time'
import { useStart } from './useStart'
import { useWords } from './useWords'

/** Records the tour left in the bank, each with its page. */
const FOUND = [
  ['approval', '/approvals/'],
  ['reference', '/journal/'],
  ['EOD', '/batch/'],
  ['EOM', '/batch/'],
  ['SOD', '/batch/'],
  ['recon', '/reconciliation?run='],
] as const

function Steps({ tour, progress }: { tour: TourId; progress: Progress | undefined }) {
  const t = useT(start)
  const words = useWords()
  return (
    <ol className={styles.steps}>
      {stepsOf(tour).map(({ id, check }, index) => {
        const state = progress ? (progress.done[id] ?? 'OPEN') : undefined
        const text = state === 'DONE' && check ? words(tour, id, 'done', progress?.facts) : undefined
        return (
          <li key={id}>
            <span className={styles.number}>{index + 1}</span>
            <span className={styles.step}>
              {words(tour, id, 'title')}
              {text && <span className={styles.result}>{text}</span>}
            </span>
            {state && <StatusWord code={state === 'DONE' ? 'COMPLETED' : 'INACTIVE'} word={t(`step.${state}`)} />}
          </li>
        )
      })}
    </ol>
  )
}

/** Shows how the promised minutes come about, because nobody timed them. */
function Counted({ tour }: { tour: TourId }) {
  const t = useT(start)
  const { words, clicks, fields, lines, steps, seconds } = timeOf(measuresOf(tour), useLanguage())
  return (
    <>
      <Facts
        items={[
          { label: t('counted.words'), value: t('counted.words.rate', { count: words }) },
          { label: t('counted.clicks'), value: t('counted.clicks.rate', { count: clicks }) },
          fields > 0 && { label: t('counted.fields'), value: t('counted.fields.rate', { count: fields }) },
          lines > 0 && { label: t('counted.lines'), value: t('counted.lines.rate', { count: lines }) },
          { label: t('counted.steps'), value: t('counted.steps.rate', { count: steps }) },
          { label: t('counted.total'), value: <strong>{t('counted.total.value', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })}</strong> },
        ]}
      />
      <p className={styles.note}>{t('counted.body')}</p>
    </>
  )
}

/** Closing a month works once per sandbox, so the bank has to stand on its first day. */
function Needs() {
  const t = useT(start)
  const { users } = useSession()
  const { data: day } = useRead('system/business-day', {})
  if (!day) return null
  if (day.businessDate === FIRST_DAY && day.state === 'OPEN') return <p>{t('needs.ready')}</p>
  return (
    <>
      <p className={styles.before}>{t('needs.fresh', { teller: users.find(({ userId }) => userId === TELLER)?.name ?? TELLER })}</p>
      <ResetSandbox onDone={() => focusTitle()} />
    </>
  )
}

function Tour({ tour }: { tour: TourId }) {
  const t = useT(start)
  const language = useLanguage()
  const stored = useStore(tourStore)
  const progress = stored?.tour === tour ? stored : undefined
  const { status, busy, begin, resume } = useStart()(tour)
  const finished = status === 'FINISHED'
  const next = TOUR_IDS[TOUR_IDS.indexOf(tour) + 1]
  const found = FOUND.flatMap(([fact, page]) => (progress?.facts[fact] ? [{ label: t(`found.${fact}`), value: <Identifier value={progress.facts[fact]} to={`${page}${progress.facts[fact]}`} /> }] : []))
  usePageMessage(finished ? { text: t('finished'), tone: 'ok' } : { text: t(`${tour}.for`) })
  usePrimaryAction(status === 'OPEN' ? { label: t('resume'), run: () => void resume(), busy } : { label: t(finished ? 'again' : 'start'), run: () => void begin(), busy })
  const { minutes } = timeOf(measuresOf(tour), language)
  const count = stepsOf(tour).length
  return (
    <Page title={t(tour)} code="NXTOU02" sub={t('tour.sub', { count, minutes })} tools={<LinkButton to="/tours">{t('tour.all')}</LinkButton>}>
      <Sheet>
        {finished && (
          <Section title={t('found')}>
            {found.length > 0 && <Facts items={found} />}
            {found.length === 0 && <p>{t('found.none')}</p>}
            {next && (
              <div className={styles.after}>
                <LinkButton to={`/tours/${next}`}>{`${t('next')}: ${t(next)}`}</LinkButton>
              </div>
            )}
          </Section>
        )}
        {!finished && (
          <Section title={t('about.do')}>
            <p className={styles.statement}>{t(`${tour}.do`)}</p>
          </Section>
        )}
        {tour === 'banking' && !progress && (
          <Section title={t('needs')}>
            <Needs />
          </Section>
        )}
        <Section title={t('steps')} note={t('steps.count', { count })} flush>
          <Steps tour={tour} progress={progress} />
        </Section>
        <Section title={t('counted')} note={t('counted.note')}>
          <Counted tour={tour} />
        </Section>
      </Sheet>
    </Page>
  )
}

/** What a path holds before it starts, and what came of it afterwards. */
export default function TourPage({ params }: PageProps) {
  const t = useT(start)
  const { client } = useBank()
  const { tour } = params
  if (isTourId(tour) && client.demo) return <Tour tour={tour} />
  return (
    <Page title={t(isTourId(tour) ? tour : 'tour.missing')} code="NXTOU02">
      <Sheet>
        {!isTourId(tour) ? (
          <EmptyState title={t('tour.missing')} action={<LinkButton to="/tours">{t('tour.all')}</LinkButton>}>
            {t('tour.missing.body')}
          </EmptyState>
        ) : (
          <Notice title={t('where')}>
            <p>{t('what.server')}</p>
          </Notice>
        )}
      </Sheet>
    </Page>
  )
}
