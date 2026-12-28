import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: false,
  routes: [{ option: 44, code: 'NXLAB01', path: '/lab', title: nav.ref('lab'), permissions: [], load: planned }],
})
