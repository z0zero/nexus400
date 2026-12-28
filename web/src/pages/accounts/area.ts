import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: false,
  routes: [{ option: 5, code: 'NXACC01', path: '/accounts', title: nav.ref('accounts'), permissions: ['account:read'], load: planned }],
})
