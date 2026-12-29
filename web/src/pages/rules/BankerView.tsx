import type { RuleBody, RuleHead } from '@/data/rules'
import { ruleOf } from '@/data/rules'
import { useLanguage, useT } from '@/i18n/core'
import { errorEntry } from '@/i18n/errors'
import { rules } from '@/i18n/rules.id'
import { scenarios as titles } from '@/i18n/scenarios.id'
import { useNames } from '@/i18n/useNames'
import { href } from '@/lib/router'
import { Facts } from '@/ui/Facts'
import { ScenarioLink } from '@/ui/ScenarioLink'
import { Section } from '@/ui/Sheet'
import { ExampleView } from './Example'
import styles from './Rules.module.css'

type ScenarioId = keyof (typeof titles)['en']

/** Messages of this rule first, then those its paragraph names. The latter lead to their own rule. */
function Messages({ rule }: { rule: RuleHead }) {
  const language = useLanguage()
  return (
    <ul className={styles.messages}>
      {[...rule.errors, ...rule.mentions].map((symbol) => {
        const { code, [language]: text } = errorEntry(symbol)
        const home = ruleOf({ error: symbol })
        return (
          <li key={symbol}>
            <span className="mono">{code}</span>
            <span>{home && home !== rule.id ? <a href={href(`/rules/${home}`)}>{text}</a> : text}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function BankerView({ rule, body }: { rule: RuleHead; body: RuleBody }) {
  const t = useT(rules)
  const language = useLanguage()
  const name = useNames()
  const title = useT(titles)
  const { codes, operations, scenarios } = rule
  const { example } = body
  return (
    <>
      <Section title={t('what')} note={<a href={href(`/rules?area=${rule.area}`)}>{t(`area.${rule.area}` as 'area.posting')}</a>}>
        <p className={styles.statement}>{rule.what[language]}</p>
        {codes.length + operations.length > 0 && (
          <Facts
            layout="pairs"
            items={[
              codes.length > 0 && { label: t('applies.codes'), value: codes.map((code) => `${code} ${name('txn', code)}`).join(', ') },
              operations.length > 0 && { label: t('applies.operations'), value: operations.map((code) => name('op', code)).join(', ') },
            ]}
          />
        )}
      </Section>
      <Section title={t('why')}>
        <p className={styles.prose}>{body.why[language]}</p>
        {body.decisions.length > 0 && (
          <p className={styles.decisions}>
            {body.decisions.map((number) => (
              <a key={number} href={href(`/architecture/decisions/${number}`)}>
                {t('why.decision', { number })}
              </a>
            ))}
          </p>
        )}
      </Section>
      {example && (
        <Section title={t('example')} note={<>{t('example.note')} <ScenarioLink scenario={example.scenario} /></>}>
          <ExampleView example={example} work={body.work} />
        </Section>
      )}
      {rule.errors.length + rule.mentions.length > 0 && (
        <Section title={t('messages')} note={t('messages.note')}>
          <Messages rule={rule} />
        </Section>
      )}
      <Section title={t('scenarios')} note={scenarios.length > 0 ? t('scenarios.note') : undefined}>
        {scenarios.length === 0 ? (
          <p className={styles.prose}>{t('scenarios.none')}</p>
        ) : (
          <ul className={styles.messages}>
            {scenarios.map((id) => (
              <li key={id}>
                <ScenarioLink scenario={id} />
                <span>{title(id as ScenarioId)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
