import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: true,
  routes: [
    { option: 12, code: 'NXLON01', path: '/loans', title: nav.ref('loans'), permissions: ['loan:read', 'loan:repay'], load: () => import('./LoansPage') },
    // Before the loan itself, because the first matching address wins.
    { code: 'NXLON02', path: '/loans/new', title: nav.ref('loanNew'), permissions: ['loan:originate'], load: () => import('./ApplicationPage') },
    { code: 'NXLON03', path: '/loans/:accountNo', title: nav.ref('loan'), permissions: ['loan:read', 'loan:repay'], load: () => import('./LoanPage') },
  ],
})
