import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: true,
  routes: [{ option: 33, code: 'NXPRM01', path: '/admin', title: nav.ref('admin'), permissions: ['params:read'], load: () => import('./AdminPage') }],
})
