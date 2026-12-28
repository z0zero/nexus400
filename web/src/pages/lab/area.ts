import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [
    { option: 44, code: 'NXLAB01', path: '/lab', title: nav.ref('lab'), permissions: [], load: () => import('./LabPage') },
    { code: 'NXLAB02', path: '/lab/:experiment', title: nav.ref('experiment'), permissions: [], load: () => import('./ExperimentPage') },
  ],
})
