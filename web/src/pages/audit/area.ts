import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: false,
  routes: [{ option: 32, code: 'NXAUD01', path: '/audit', title: nav.ref('audit'), permissions: ['audit:read'], load: planned }],
})
