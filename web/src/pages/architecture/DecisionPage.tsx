import type { PageProps } from '@/app/area'
import { useDecisions, useRuleIndex, type Decision } from '@/data/rules'
import { architecture } from '@/i18n/architecture.id'
import { useLanguage, useT } from '@/i18n/core'
import { usePageMessage } from '@/lib/dock'
import { href } from '@/lib/router'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { Marked } from '@/ui/Marked'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import styles from './Architecture.module.css'

/** The rules a decision led to, by name. */
function Rules({ ids }: { ids: readonly string[] }) {
  const t = useT(architecture)
  const language = useLanguage()
  const index = useRuleIndex().data
  return (
    <Section title={t('decision.rules')} note={t('decision.rules.note')}>
      <ul className={styles.follows}>
        {ids.map((id) => (
          <li key={id}>
            <a href={href(`/rules/${id}`)}>{index?.rules.find((rule) => rule.id === id)?.title[language] ?? id}</a> <span className="mono">{id}</span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Record({ decision, next }: { decision: Decision; next: Decision }) {
  const t = useT(architecture)
  const language = useLanguage()
  const paragraphs = (texts: readonly string[]) => (
    <div className={styles.record} lang="en">
      {texts.map((text) => (
        <p key={text}>
          <Marked text={text} />
        </p>
      ))}
    </div>
  )
  return (
    <Sheet>
      <Section title={t('decision.short')} note={language === 'en' ? undefined : t('decision.language')}>
        <p className={styles.statement}>{decision.about[language]}</p>
      </Section>
      <Section title={t('decision.context')}>{paragraphs(decision.context)}</Section>
      <Section title={t('decision.decision')}>{paragraphs(decision.decision)}</Section>
      <Section title={t('decision.consequences')}>
        <ul className={styles.record} lang="en">
          {decision.consequences.map((text) => (
            <li key={text}>
              <Marked text={text} />
            </li>
          ))}
        </ul>
      </Section>
      {decision.rules.length > 0 && <Rules ids={decision.rules} />}
      <Section title={t('decision.more')}>
        <ButtonRow>
          <LinkButton to={`/architecture/decisions/${next.number}`}>{t('decision.next', { name: next.title[language] })}</LinkButton>
          <LinkButton to="/architecture">{t('title')}</LinkButton>
        </ButtonRow>
      </Section>
    </Sheet>
  )
}

/** One architecture decision: a sentence in the language of the reader, then the record as it stands in the repository. */
export default function DecisionPage({ params }: PageProps) {
  const t = useT(architecture)
  const language = useLanguage()
  const query = useDecisions()
  const all = query.data?.decisions ?? []
  const decision = all.find(({ number }) => number === params.number)
  usePageMessage(decision && { text: decision.file })
  return (
    <Page title={decision?.title[language] ?? t('decision')} code="NXARC02" sub={decision && t('decision.sub', { number: decision.number })}>
      <Ready query={query}>
        {() =>
          decision ? (
            <Record key={decision.number} decision={decision} next={all[(all.indexOf(decision) + 1) % all.length]!} />
          ) : (
            <Sheet>
              <EmptyState title={t('decision.missing')} action={<LinkButton to="/architecture">{t('title')}</LinkButton>}>
                {t('decision.missing.body')}
              </EmptyState>
            </Sheet>
          )
        }
      </Ready>
    </Page>
  )
}
