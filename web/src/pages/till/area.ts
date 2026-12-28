import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: false,
  routes: [{ option: 3, code: 'NXTIL01', path: '/till', title: nav.ref('till'), permissions: ['till:operate', 'till:read'], load: planned }],
})
