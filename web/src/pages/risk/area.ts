import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: false,
  routes: [{ option: 31, code: 'NXRSK01', path: '/risk', title: nav.ref('risk'), permissions: ['risk:read'], load: planned }],
})
