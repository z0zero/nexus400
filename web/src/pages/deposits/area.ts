import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: false,
  routes: [{ option: 11, code: 'NXTDP01', path: '/deposits', title: nav.ref('deposits'), permissions: ['account:read'], load: planned }],
})
