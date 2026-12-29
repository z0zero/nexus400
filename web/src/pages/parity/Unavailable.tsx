import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { Button } from '@/ui/Button'
import { Notice } from '@/ui/States'

/** The evidence is downloaded with the page. Without a network it can be missing. */
export function Unavailable({ onRetry }: { onRetry: () => void }) {
  const say = useT(common)
  const t = useT(parity)
  return (
    <Notice tone="wait" title={t('unavailable')} takeFocus actions={<Button onClick={onRetry}>{say('tryAgain')}</Button>}>
      <p>{t('unavailable.body')}</p>
    </Notice>
  )
}
