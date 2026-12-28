import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: false,
  routes: [{ option: 13, code: 'NXFXD01', path: '/fx', title: nav.ref('fx'), permissions: ['fx:deal', 'params:read'], load: planned }],
})
