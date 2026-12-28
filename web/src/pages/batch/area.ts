import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: false,
  routes: [{ option: 30, code: 'NXBAT01', path: '/batch', title: nav.ref('batch'), permissions: ['batch:read'], load: planned }],
})
