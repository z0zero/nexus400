import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: false,
  routes: [{ option: 43, code: 'NXARC01', path: '/architecture', title: nav.ref('architecture'), permissions: [], load: planned }],
})
