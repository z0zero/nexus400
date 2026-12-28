import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'
import { parity } from '@/i18n/parity.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [
    { option: 41, code: 'NXPAR01', path: '/parity', title: nav.ref('parity'), permissions: [], load: () => import('./ParityPage') },
    { code: 'NXPAR02', path: '/parity/:scenario', title: parity.ref('scenario'), permissions: [], load: () => import('./ScenarioPage') },
  ],
})
