import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'books',
  ready: false,
  routes: [{ option: 21, code: 'NXGLB01', path: '/ledger', title: nav.ref('ledger'), permissions: ['gl:read'], load: planned }],
})
