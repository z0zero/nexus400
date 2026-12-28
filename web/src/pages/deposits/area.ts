import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: true,
  routes: [
    { option: 11, code: 'NXTDP01', path: '/deposits', title: nav.ref('deposits'), permissions: ['account:read'], load: () => import('./DepositsPage') },
    // Before the deposit page, because the first matching address wins.
    { code: 'NXTDP02', path: '/deposits/new', title: nav.ref('depositNew'), permissions: ['deposit:write'], load: () => import('./NewDepositPage') },
    { code: 'NXTDP03', path: '/deposits/:accountNo', title: nav.ref('deposit'), permissions: ['account:read'], load: () => import('./DepositPage') },
  ],
})
