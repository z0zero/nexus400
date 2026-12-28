import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: false,
  routes: [{ option: 41, code: 'NXPAR01', path: '/parity', title: nav.ref('parity'), permissions: [], load: planned }],
})
