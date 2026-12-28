import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: false,
  routes: [{ option: 40, code: 'NXMNU01', path: '/terminal', title: nav.ref('terminal'), permissions: [], load: planned }],
})
