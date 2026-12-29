import type { PageProps } from '@/app/area'
import { useRuleArea, useRuleIndex, type RuleHead, type RuleIndex } from '@/data/rules'
import { useLanguage, useT } from '@/i18n/core'
import { rules } from '@/i18n/rules.id'
import { usePageMessage } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { useQueryState } from '@/lib/router'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Segments } from '@/ui/Tabs'
import { BankerView } from './BankerView'
import { DeveloperView } from './DeveloperView'

function RuleSheet({ rule, index, developer }: { rule: RuleHead; index: RuleIndex; developer: boolean }) {
  const t = useT(rules)
  const language = useLanguage()
  const query = useRuleArea(rule.area)
  const next = index.rules[index.rules.indexOf(rule) + 1] ?? index.rules[0]!
  return (
    <Sheet busy={query.fetching}>
      <Ready query={query}>
        {(area) => {
          const body = area.rules[rule.id]
          return body && (developer ? <DeveloperView key={rule.id} body={body} area={area} /> : <BankerView rule={rule} body={body} index={index} />)
        }}
      </Ready>
      <Section title={t('more')}>
        <ButtonRow>
          <LinkButton to={`/rules/${next.id}${developer ? '?view=developer' : ''}`}>{t('next', { name: next.title[language] })}</LinkButton>
          <LinkButton to="/rules">{t('all')}</LinkButton>
        </ButtonRow>
      </Section>
    </Sheet>
  )
}

/** One rule, to read as a banker or as a developer. F9 turns it over, as it turns a form over to the 5250. */
export default function RulePage({ params }: PageProps) {
  const t = useT(rules)
  const language = useLanguage()
  const query = useRuleIndex()
  const [{ view }, setView] = useQueryState()
  const developer = view === 'developer'
  const show = (next: 'banker' | 'developer') => setView({ view: next === 'developer' ? next : undefined })
  const id = (params.rule ?? '').toUpperCase()
  const rule = query.data?.rules.find((entry) => entry.id === id)
  useKeys(rule ? [{ key: 'F9', label: t(developer ? 'key.banker' : 'key.developer'), run: () => show(developer ? 'banker' : 'developer') }] : [])
  usePageMessage(rule ? { text: t(developer ? 'message.developer' : 'message.banker') } : undefined)
  return (
    <Page
      title={rule?.title[language] ?? t('title')}
      code="NXRUL02"
      sub={rule && <span className="mono">{rule.id}</span>}
      tools={
        rule && (
          <Segments
            label={t('view')}
            value={developer ? 'developer' : 'banker'}
            options={[
              { value: 'banker', label: t('view.banker') },
              { value: 'developer', label: t('view.developer') },
            ]}
            onChange={show}
          />
        )
      }
    >
      {rule && query.data ? (
        <RuleSheet key={rule.id} rule={rule} index={query.data} developer={developer} />
      ) : (
        <Sheet busy={query.fetching}>
          <Ready query={query}>
            {() => (
              <EmptyState title={t('missing')} action={<LinkButton to="/rules">{t('all')}</LinkButton>}>
                {t('missing.body')}
              </EmptyState>
            )}
          </Ready>
        </Sheet>
      )}
    </Page>
  )
}
