import { useT, useText } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useLocation } from '@/lib/router'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState } from '@/ui/States'
import { findRoute } from './routes'

/** Placeholder for a registered page that is not built. It says so and is never linked from the menu. */
export default function PlannedPage() {
  const t = useT(nav)
  const text = useText()
  const { path } = useLocation()
  const route = findRoute(path)?.route
  const title = route ? text(route.title) : ''
  return (
    <Page title={title} code={route?.code}>
      <Sheet>
        <EmptyState title={t('planned.title')}>{t('planned.body', { page: title })}</EmptyState>
      </Sheet>
    </Page>
  )
}
