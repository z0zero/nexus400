import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [
    { option: 43, code: 'NXARC01', path: '/architecture', title: nav.ref('architecture'), permissions: [], load: () => import('./ArchitecturePage') },
    { code: 'NXARC02', path: '/architecture/decisions/:number', title: nav.ref('architecture.decision'), permissions: [], load: () => import('./DecisionPage') },
  ],
})
