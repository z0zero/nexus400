import { area } from '@/app/area'
import { lab } from '@/i18n/lab.id'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [
    { option: 44, code: 'NXLAB01', path: '/lab', title: nav.ref('lab'), permissions: [], load: () => import('./LabPage') },
    { code: 'NXLAB02', path: '/lab/:experiment', title: lab.ref('experiment'), permissions: [], load: () => import('./ExperimentPage') },
  ],
})
