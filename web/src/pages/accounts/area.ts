import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [
    { option: 5, code: 'NXACC01', path: '/accounts', title: nav.ref('accounts'), permissions: ['account:read'], load: () => import('./AccountsPage') },
    // Before the account page, because the first matching address wins.
    { code: 'NXACC04', path: '/accounts/open', title: nav.ref('accountOpen'), permissions: ['account:write'], load: () => import('./OpenAccountPage') },
    { code: 'NXACC02', path: '/accounts/:accountNo', title: nav.ref('account'), permissions: ['account:read'], load: () => import('./AccountPage') },
    { code: 'NXACC03', path: '/accounts/:accountNo/statement', title: nav.ref('statement'), permissions: ['account:read'], load: () => import('./StatementPage') },
  ],
})
