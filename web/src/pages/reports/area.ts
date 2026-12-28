import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'books',
  ready: false,
  routes: [{ option: 22, code: 'NXRPT01', path: '/reports', title: nav.ref('reports'), permissions: ['report:branch', 'report:finance'], load: planned }],
})
