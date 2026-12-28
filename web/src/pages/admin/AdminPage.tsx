import { useSession } from '@/data/session'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { usePageMessage } from '@/lib/dock'
import { useQueryState } from '@/lib/router'
import { Page, Sheet } from '@/ui/Sheet'
import { Tabs } from '@/ui/Tabs'
import { Calendar } from './Calendar'
import { Limits } from './Limits'
import { Parameters } from './Parameters'
import { Products } from './Products'
import { Roles } from './Roles'

const VIEWS = { parameters: Parameters, limits: Limits, products: Products, calendar: Calendar, roles: Roles } as const
type View = keyof typeof VIEWS

/** The parameters in force can change while the bank runs. Everything else here is the shared catalogue of all engines. */
export default function AdminPage() {
  const t = useT(admin)
  const title = useT(nav)
  const { can } = useSession()
  const [state, setState] = useQueryState()
  const view: View = state.view && state.view in VIEWS ? (state.view as View) : 'parameters'
  const Panel = VIEWS[view]
  usePageMessage(view === 'parameters' ? (can('params:write') ? { text: t('parameters.message') } : undefined) : { text: t('release') })
  return (
    <Page title={title('admin')} code="NXPRM01" sub={t('sub')}>
      <Sheet>
        <Tabs
          label={t('views')}
          tabs={(Object.keys(VIEWS) as View[]).map((id) => ({ id, label: t(`view.${id}`) }))}
          selected={view}
          onSelect={(next) => setState({ ...Object.fromEntries(Object.keys(state).map((key) => [key, undefined])), view: next === 'parameters' ? undefined : next })}
        >
          <Panel />
        </Tabs>
      </Sheet>
    </Page>
  )
}
