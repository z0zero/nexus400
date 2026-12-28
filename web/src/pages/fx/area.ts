import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: true,
  routes: [
    { option: 13, code: 'NXFXD01', path: '/fx', title: nav.ref('fx'), permissions: ['fx:deal', 'params:read'], load: () => import('./FxPage') },
    { code: 'NXFXD02', path: '/fx/deal', title: nav.ref('fxDeal'), permissions: ['fx:deal'], load: () => import('./DealPage') },
    { code: 'NXFXD03', path: '/fx/rate', title: nav.ref('fxRate'), permissions: ['fx:rate'], load: () => import('./RatePage') },
  ],
})
