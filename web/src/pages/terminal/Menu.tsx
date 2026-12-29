import { useState } from 'react'
import { useSession } from '@/data/session'
import { errorEntry, errorText } from '@/i18n/errors'
import { session } from '@/i18n/session.id'
import { useT, useText } from '@/i18n/core'
import { usePageMessage, type Message } from '@/lib/dock'
import { Field, Hotspot, Text } from '@/ui/terminal/parts'
import { SessionLine } from './SessionLine'
import { SessionPanel } from './SessionPanel'
import type { Screen, SessionControls } from './screens'
import { useDigits } from './useDigits'

interface Option {
  number: string
  row: number
  label: 'menu.transfer' | 'menu.inquiry' | 'menu.journal' | 'menu.approvals' | 'menu.batch' | 'menu.off'
  /** One of these is enough. Empty for sign off. */
  permissions: readonly string[]
  screen: Screen
}

const OPTIONS: readonly Option[] = [
  { number: '1', row: 8, label: 'menu.transfer', permissions: ['transfer:post'], screen: { at: 'TRANSFER' } },
  { number: '2', row: 9, label: 'menu.inquiry', permissions: ['journal:read'], screen: { at: 'INQUIRY' } },
  { number: '3', row: 10, label: 'menu.journal', permissions: ['journal:read'], screen: { at: 'JOURNAL' } },
  { number: '4', row: 11, label: 'menu.approvals', permissions: ['approval:read', 'journal:read'], screen: { at: 'APPROVALS' } },
  { number: '5', row: 12, label: 'menu.batch', permissions: ['batch:read'], screen: { at: 'BATCH' } },
  { number: '90', row: 14, label: 'menu.off', permissions: [], screen: { at: 'SIGN_ON' } },
]

export function Menu({ open, back }: SessionControls) {
  const t = useT(session)
  const say = useText()
  const { can } = useSession()
  const [entry, setEntry] = useState('')
  const [problem, setProblem] = useState<Message>()
  const digits = useDigits()
  const message = digits.error ?? problem ?? { text: t('menu.message') }
  usePageMessage(message)

  const run = (number: string) => {
    const option = OPTIONS.find((candidate) => candidate.number === String(Number(number)))
    if (number === '') setProblem({ text: t('menu.message'), tone: 'fail' })
    else if (!option) setProblem({ text: t('menu.wrong', { option: number }), tone: 'fail' })
    else if (option.permissions.length > 0 && !option.permissions.some(can)) setProblem({ text: say(errorText('FORBIDDEN')), tone: 'fail', code: errorEntry('FORBIDDEN').code })
    else if (option.screen.at === 'SIGN_ON') back()
    else open(option.screen)
  }
  return (
    <SessionPanel id="session-menu" code="NXMENU" title="Nexus400" message={message} enter={t('run')} onEnter={() => run(entry)} onReset={digits.reset}>
      <SessionLine />
      <Text row={6} heading>
        {t('menu.select')}
      </Text>
      {OPTIONS.map(({ number, row, label }) => (
        <Hotspot key={number} row={row} col={7} span={40} onUse={() => run(number)}>
          {`${number.padStart(2)}. ${t(label)}`}
        </Hotspot>
      ))}
      <Field
        id="session-option"
        row={20}
        at={13}
        width={2}
        label={t('menu.selection')}
        maxLength={2}
        inputMode="numeric"
        invalid={digits.reset !== undefined || problem?.tone === 'fail'}
        value={entry}
        onChange={(event) =>
          digits.take(event.target.value, (text) => {
            setEntry(text)
            setProblem(undefined)
          })
        }
      />
    </SessionPanel>
  )
}
