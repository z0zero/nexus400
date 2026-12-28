import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'books',
  ready: true,
  routes: [
    { option: 20, code: 'NXJRN01', path: '/journal', title: nav.ref('journal'), permissions: ['journal:read'], load: () => import('./JournalPage') },
    { code: 'NXJRN02', path: '/journal/:reference', title: nav.ref('transaction'), permissions: ['journal:read'], load: () => import('./TransactionPage') },
  ],
})
