import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'books',
  ready: true,
  routes: [
    { option: 21, code: 'NXGLB01', path: '/ledger', title: nav.ref('ledger'), permissions: ['gl:read'], load: () => import('./LedgerPage') },
    { code: 'NXGLB02', path: '/ledger/entry', title: nav.ref('ledgerEntry'), permissions: ['gl:post'], load: () => import('./EntryPage') },
    { code: 'NXGLB03', path: '/ledger/snapshots', title: nav.ref('ledgerSnapshots'), permissions: ['gl:read', 'batch:read'], load: () => import('./SnapshotPage') },
    { code: 'NXGLB04', path: '/ledger/:gl', title: nav.ref('ledgerAccount'), permissions: ['gl:read'], load: () => import('./AccountPage') },
  ],
})
