import { useState } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { Button } from './Button'
import { Icon } from './icons'
import styles from './CopyButton.module.css'

export function CopyButton({ value }: { value: string }) {
  const t = useT(common)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      setCopied(false) // the browser refused; the value stays selectable on screen
    }
  }
  return (
    <Button className={styles.copy} look="quiet" onClick={() => void copy()} onBlur={() => setCopied(false)} aria-label={copied ? t('copied') : t('copyValue', { value })} data-print="hide">
      <Icon name={copied ? 'check' : 'copy'} />
      {copied ? t('copied') : t('copy')}
    </Button>
  )
}
