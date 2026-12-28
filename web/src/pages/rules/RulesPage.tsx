import errors from '@contracts/catalog/errors.json'
import type { RuleHead, RuleIndex } from '@/data/rules'
import { ruleOf, useRuleIndex } from '@/data/rules'
import { useLanguage, useT, type Translate } from '@/i18n/core'
import { errorEntry } from '@/i18n/errors'
import { rules } from '@/i18n/rules.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { href, navigate, useQueryState } from '@/lib/router'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { SearchBox } from '@/ui/SearchBox'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { findRules } from './search'
import styles from './Rules.module.css'

type T = Translate<keyof typeof rules.en & string>
type AreaKey = 'area.posting'

const QUESTIONS = ['CMD-IDEMPOTENCY', 'JRN-INTERBRANCH', 'CTL-AUTHORITY', 'CMD-LOCK-ORDER', 'PAY-ANSWER', 'INT-ROUNDING', 'JRN-IMMUTABLE'] as const
const FILTERS = ['area', 'code', 'error'] as const
const RESULTS = 'rule-results'

/** Messages that have a rule of their own, in the order of their codes. */
const MESSAGES = errors.errors.filter(({ symbol }) => ruleOf({ error: symbol }) !== undefined)

function Overview({ index, t }: { index: RuleIndex; t: T }) {
  return (
    <>
      <Section title={t('questions')} note={t('questions.note')}>
        <ul className={styles.questions}>
          {QUESTIONS.map((id) => (
            <li key={id}>
              <a href={href(`/rules/${id}`)}>{t(`question.${id}`)}</a>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t('areas')} note={t('areas.note')} flush>
        <ul className={styles.areas}>
          {index.areas.map((area) => (
            <li key={area}>
              <a href={href(`/rules?area=${area}`)}>{t(`area.${area}` as AreaKey)}</a>
              <p>{t(`area.${area}.about` as AreaKey)}</p>
              <span className={styles.count}>{t('count', { count: index.rules.filter((rule) => rule.area === area).length })}</span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}

/** One rule in the list: its name, what it says, and the codes it is known by. */
function Result({ rule, t }: { rule: RuleHead; t: T }) {
  const language = useLanguage()
  const codes = [...rule.codes, ...rule.errors.map((symbol) => errorEntry(symbol).code)]
  return (
    <li className={styles.result}>
      <a href={href(`/rules/${rule.id}`)}>{rule.title[language]}</a>
      <p>{rule.what[language]}</p>
      <p className={styles.marks}>
        <span>{t(`area.${rule.area}` as AreaKey)}</span>
        <span className="mono">{rule.id}</span>
        {codes.filter((code) => !rule.id.endsWith(`-${code}`)).map((code) => (
          <span key={code} className="mono">
            {code}
          </span>
        ))}
      </p>
    </li>
  )
}

export default function RulesPage() {
  const t = useT(rules)
  const language = useLanguage()
  const name = useNames()
  const query = useRuleIndex()
  const [filters, setFilters] = useQueryState()
  const { q, area, code, error } = filters
  const active = FILTERS.filter((filter) => filters[filter]).length
  const searching = active > 0 || Boolean(q)
  const index = query.data
  const found = index && searching ? findRules(index.rules, { words: q, area, code, error }, language, (txn) => name('txn', txn)) : undefined
  usePageMessage(
    found ? { text: found.length > 0 ? t('message.found', { count: found.length }) : t('message.none') } : index ? { text: t('message.areas', { count: index.rules.length, areas: index.areas.length }) } : undefined,
  )
  /** Enter opens the only answer, or goes to the first of several. */
  const enter = () => {
    if (found?.length === 1) navigate(`/rules/${found[0]!.id}`)
    else document.querySelector<HTMLElement>(`#${RESULTS} a`)?.focus()
    return Promise.resolve()
  }
  return (
    <Page title={t('title')} code="NXRUL01" sub={t('sub')}>
      <Sheet busy={query.fetching}>
        <SearchBox id="rule-search" label={t('search')} value={q} onChange={(words) => setFilters({ q: words })} onEnter={enter} />
        <FilterBar active={active} onClear={() => setFilters(Object.fromEntries(FILTERS.map((filter) => [filter, undefined])))}>
          <SelectFilter id="rule-area" label={t('filter.area')} all={t('filter.area.all')} value={area} options={(index?.areas ?? []).map((value) => ({ value, label: t(`area.${value}` as AreaKey) }))} onChange={(value) => setFilters({ area: value })} />
          <SelectFilter
            id="rule-code"
            label={t('filter.code')}
            all={t('filter.code.all')}
            value={code}
            options={(index?.rules ?? []).flatMap((rule) => rule.codes).map((value) => ({ value, label: `${value} ${name('txn', value)}` }))}
            onChange={(value) => setFilters({ code: value })}
          />
          <SelectFilter id="rule-error" label={t('filter.error')} all={t('filter.error.all')} value={error} options={MESSAGES.map((entry) => ({ value: entry.code, label: `${entry.code} ${entry[language]}` }))} onChange={(value) => setFilters({ error: value })} />
        </FilterBar>
        <Ready query={query}>
          {(all) =>
            !found ? (
              <Overview index={all} t={t} />
            ) : found.length === 0 ? (
              <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
            ) : (
              <Section title={area ? t(`area.${area}` as AreaKey) : t('results')} note={t('count', { count: found.length })} flush>
                <ul id={RESULTS} className={styles.results}>
                  {found.map((rule) => (
                    <Result key={rule.id} rule={rule} t={t} />
                  ))}
                </ul>
              </Section>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
