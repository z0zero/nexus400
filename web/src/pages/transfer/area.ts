import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [
    { option: 2, code: 'NXTRF01', path: '/transfer', title: nav.ref('transfer'), permissions: ['transfer:post'], load: () => import('./TransferPage') },
    { code: 'NXTRF03', path: '/receipt/:reference', title: nav.ref('receipt'), permissions: ['journal:read'], load: () => import('./ReceiptPage') },
  ],
})
