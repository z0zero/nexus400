import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: false,
  routes: [{ option: 12, code: 'NXLON01', path: '/loans', title: nav.ref('loans'), permissions: ['loan:read', 'loan:repay'], load: planned }],
})
