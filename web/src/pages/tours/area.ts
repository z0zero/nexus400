import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'guide',
  ready: false,
  routes: [{ option: 50, code: 'NXTOU01', path: '/tours', title: nav.ref('tours'), permissions: [], load: planned }],
})
