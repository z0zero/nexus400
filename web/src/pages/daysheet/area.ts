import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [{ option: 1, code: 'NXDAY01', path: '/', title: nav.ref('daySheet'), permissions: ['journal:read', 'batch:read', 'params:read'], load: () => import('./DaySheetPage') }],
})
