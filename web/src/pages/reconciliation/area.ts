import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'books',
  ready: true,
  routes: [{ option: 23, code: 'NXREC01', path: '/reconciliation', title: nav.ref('reconciliation'), permissions: ['recon:read'], load: () => import('./ReconciliationPage') }],
})
