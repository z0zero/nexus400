import { useEffect } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { formatDecimal } from '@/lib/money'
import { Button } from './Button'
import { Icon } from './icons'
import styles from './Pagination.module.css'

interface PaginationProps {
  page: number
  size: number
  total: number
  onPage: (page: number) => void
}

export function Pagination({ page, size, total, onPage }: PaginationProps) {
  const t = useT(common)
  const last = Math.max(0, Math.ceil(total / size) - 1)
  // An old address can ask for a page the list no longer has.
  const beyond = total > 0 && page > last
  useEffect(() => {
    if (beyond) onPage(last)
  })
  if (total <= size || beyond) return null
  const count = (value: number) => formatDecimal(String(value), 0)
  return (
    <nav className={styles.pagination} aria-label={t('pageOf', { page: count(page + 1), pages: count(last + 1) })}>
      <span className="help">{t('rowsShown', { from: count(page * size + 1), to: count(Math.min(total, (page + 1) * size)), total: count(total) })}</span>
      <Button iconOnly data-print="hide" aria-label={t('previousPage')} disabled={page === 0} onClick={() => onPage(page - 1)}>
        <Icon name="left" />
      </Button>
      <Button iconOnly data-print="hide" aria-label={t('nextPage')} disabled={page >= last} onClick={() => onPage(page + 1)}>
        <Icon name="right" />
      </Button>
    </nav>
  )
}
