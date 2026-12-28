import type { ApprovalDetail } from '@/data/contract'
import { useParameters } from '@/data/parameters'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { useParameterWords } from './useParameterWords'

/** For the administrator who decides: the value in force beside the one asked for. */
export function ParameterEffect({ approval: { payload, status } }: { approval: ApprovalDetail }) {
  const t = useT(admin)
  const words = useParameterWords()
  const [key, value] = [textOf(payload, 'key'), textOf(payload, 'value')]
  const parameter = useParameters()?.get(key)
  if (!parameter) return null
  return (
    <EffectSection
      note={key}
      facts={[
        { label: t('col.parameter'), value: words.name(key) },
        { label: t('dialog.now'), value: words.value(key, parameter.type, parameter.value) },
        { label: t('dialog.value'), value: <strong>{words.value(key, parameter.type, value)}</strong> },
        { label: t('col.effect'), value: words.effect(parameter), wide: true },
        status === 'PENDING' && { label: t('effect.when'), value: t(parameter.value === value ? 'effect.none' : 'effect.later'), wide: true },
      ]}
    />
  )
}
