import { useState } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { download, toCsv, type CsvRow } from '@/lib/csv'
import { say } from '@/lib/dock'
import { Button, ButtonRow } from './Button'

interface ExportActionsProps {
  /** File name without its ending. */
  name: string
  /** Read when the button is pressed, because a long list may need more pages than the screen shows. */
  rows: () => readonly CsvRow[] | Promise<readonly CsvRow[]>
}

export function ExportActions({ name, rows }: ExportActionsProps) {
  const t = useT(common)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const content = await rows()
      download(`${name}.csv`, toCsv(content))
      say({ text: t('csv.done', { name: `${name}.csv`, count: content.length - 1 }), tone: 'ok' })
    } catch {
      say({ text: t('failed.title'), tone: 'fail' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <ButtonRow>
      <Button busy={busy} onClick={() => void save()}>
        {t('csv')}
      </Button>
      <Button onClick={() => window.print()}>{t('print')}</Button>
    </ButtonRow>
  )
}
