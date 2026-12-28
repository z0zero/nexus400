import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: false,
  routes: [{ option: 42, code: 'NXRUL01', path: '/rules', title: nav.ref('rules'), permissions: [], load: planned }],
})
