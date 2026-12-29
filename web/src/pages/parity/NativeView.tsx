import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { Section } from '@/ui/Sheet'
import { Notice } from '@/ui/States'
import { Command } from './Command'
import { runOf, type Evidence } from './evidence'
import styles from './Parity.module.css'
import { TallyWord } from './Outcome'

/** The commands of native/ibmi/evidence/README.md, server/docs/native-mode.md and tools/parity/README.md, in the order of a first run. */
const STEPS = [
  {
    id: 'build',
    command: `OUT=../../evidence/native/$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$OUT"
uname -a > "$OUT/system.txt"
build/build.sh spike > "$OUT/spike.txt" 2>&1
build/build.sh build > "$OUT/build.txt" 2>&1
system "STRSBS SBSD(NEXUS400/NXBATCHS)"
system "CALL PGM(NEXUS400/NXRULET)" > "$OUT/rules.txt" 2>&1
build/build.sh test > "$OUT/test.txt" 2>&1
build/build.sh diag > "$OUT/diag.txt" 2>&1
build/build.sh testclean`,
  },
  { id: 'reset', command: undefined },
  {
    id: 'server',
    command: `mvn -f server/pom.xml -B package -DskipTests
(cd web && npm ci)
export NEXUS_NATIVE_HOST=ibmi.example.com
export NEXUS_NATIVE_USER=NXRUN
export NEXUS_NATIVE_PASSWORD_FILE=$HOME/.nexus400/nxrun
export NEXUS_NATIVE_RESET_ENABLED=true
export NEXUS_NATIVE_RESET_USER=NXRST
export NEXUS_NATIVE_RESET_PASSWORD_FILE=$HOME/.nexus400/nxrst
export NEXUS_NATIVE_RESET_SOURCE_ROOT=/home/nexus/nexus400/native/ibmi
export JAVA_TOOL_OPTIONS="-Djavax.net.ssl.trustStore=$HOME/.nexus400/ibmi-trust.p12 -Djavax.net.ssl.trustStorePassword=changeit"`,
  },
  { id: 'run', command: 'node tools/parity/run.mjs native --beside evidence/native/<UTC time>' },
  {
    id: 'publish',
    command: `python3 tools/evidence/native_manifest.py write evidence/native/<UTC time>
node tools/evidence/index.mjs
git add evidence && git commit`,
  },
] as const

function Status({ evidence }: { evidence: Evidence }): ReactNode {
  const t = useT(parity)
  const run = runOf(evidence, 'native')
  const reasons = [...new Set(run?.results.flatMap(({ reason }) => reason ?? []))]
  if (run && run.summary.pending < run.summary.scenarios)
    return (
      <Notice tone={run.summary.differs > 0 ? 'fail' : 'posted'} title={t('native.recorded')}>
        <p>{t('native.recorded.body', { match: run.summary.match, count: run.summary.scenarios, path: (run as { documents?: string }).documents ?? '' })}</p>
        <TallyWord tally={run.summary} of={run.summary.scenarios} />
      </Notice>
    )
  return (
    <Notice tone="wait" title={t('native.title')}>
      <p>{t('native.body')}</p>
      {reasons.length === 1 && (
        <p className={styles.reason}>
          {t('native.reason')}
          <span className={styles.digest} lang="en">
            {reasons[0]}
          </span>
        </p>
      )}
    </Notice>
  )
}

export function NativeView({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  return (
    <>
      <Section title={t('native.why')}>
        <Status evidence={evidence} />
      </Section>
      <Section title={t('native.needs')}>
        <ul className={styles.list}>
          <li>{t('native.needs.system')}</li>
          <li>{t('native.needs.machine')}</li>
        </ul>
      </Section>
      <Section title={t('native.steps')} note={t('native.steps.note')}>
        <ol className={styles.steps}>
          {STEPS.map(({ id, command }) => (
            <li key={id}>
              <h3>{t(`native.step.${id}`)}</h3>
              <p>{t(`native.step.${id}.body`)}</p>
              {command && <Command text={command} />}
            </li>
          ))}
        </ol>
      </Section>
      <Section title={t('native.after')}>
        <p className={styles.prose}>{t('native.after.body')}</p>
      </Section>
    </>
  )
}
