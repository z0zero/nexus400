import type { ComponentProps } from 'react'
import { useT } from '@/i18n/core'
import { terminal } from '@/i18n/terminal.id'
import { usePrimaryAction } from '@/lib/dock'
import { Panel } from '@/ui/terminal/Panel'

/** A screen of the session. Its Enter key, or Reset while an error holds the keyboard, also stands in the dock, because a phone has neither. */
export function SessionPanel(props: ComponentProps<typeof Panel>) {
  const t = useT(terminal)
  const { id, enter, onReset } = props
  usePrimaryAction(onReset ? { label: t('reset'), run: onReset } : { label: enter, form: id })
  return <Panel {...props} />
}
