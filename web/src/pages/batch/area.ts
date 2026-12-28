import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: true,
  routes: [
    { option: 30, code: 'NXBAT01', path: '/batch', title: nav.ref('batch'), permissions: ['batch:read'], load: () => import('./BatchPage') },
    { code: 'NXBAT02', path: '/batch/:runId', title: nav.ref('batchRun'), permissions: ['batch:read'], load: () => import('./RunPage') },
  ],
})
