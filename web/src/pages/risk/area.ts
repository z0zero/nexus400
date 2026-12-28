import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'
import { risk } from '@/i18n/risk.id'

export default area({
  group: 'operations',
  ready: true,
  routes: [
    { option: 31, code: 'NXRSK01', path: '/risk', title: nav.ref('risk'), permissions: ['risk:read'], load: () => import('./RiskPage') },
    { code: 'NXRSK02', path: '/risk/:flagId', title: risk.ref('flag.name'), permissions: ['risk:read'], load: () => import('./FlagPage') },
  ],
})
