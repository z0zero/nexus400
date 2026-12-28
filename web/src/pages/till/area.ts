import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [
    { option: 3, code: 'NXTIL01', path: '/till', title: nav.ref('till'), permissions: ['till:operate', 'till:read'], load: () => import('./TillPage') },
    { code: 'NXCSD01', path: '/till/deposit', title: nav.ref('cashDeposit'), permissions: ['cash:post'], load: async () => ({ default: (await import('./CashPage')).DepositPage }) },
    { code: 'NXCSW01', path: '/till/withdrawal', title: nav.ref('cashWithdrawal'), permissions: ['cash:post'], load: async () => ({ default: (await import('./CashPage')).WithdrawalPage }) },
    { code: 'NXCSH03', path: '/till/receipt/:reference', title: nav.ref('receipt'), permissions: ['journal:read'], load: () => import('./ReceiptPage') },
    { code: 'NXTIL02', path: '/till/close', title: nav.ref('tillClose'), permissions: ['till:operate'], load: () => import('./CloseTillPage') },
    { code: 'NXTIL03', path: '/till/close/:tellerId', title: nav.ref('tillClose'), permissions: ['till:supervise'], load: () => import('./CloseTillPage') },
    { code: 'NXTIL04', path: '/till/branch', title: nav.ref('tillBranch'), permissions: ['report:branch'], load: () => import('./BranchCashPage') },
  ],
})
