import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'guide',
  ready: true,
  routes: [
    { option: 50, code: 'NXTOU01', path: '/tours', title: nav.ref('tours'), permissions: [], load: () => import('./StartPage') },
    { code: 'NXTOU02', path: '/tours/:tour', title: nav.ref('tour'), permissions: [], load: () => import('./TourPage') },
    { code: 'NXTOU03', path: '/tours/source/:source', title: nav.ref('source'), permissions: [], load: () => import('./SourcePage') },
  ],
})
