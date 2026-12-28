import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: false,
  routes: [{ option: 33, code: 'NXPRM01', path: '/admin', title: nav.ref('admin'), permissions: ['params:read'], load: planned }],
})
