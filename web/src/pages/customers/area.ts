import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [
    { option: 4, code: 'NXCIF01', path: '/customers', title: nav.ref('customers'), permissions: ['cif:read'], load: () => import('./CustomersPage') },
    { code: 'NXCIF02', path: '/customers/:cifNo', title: nav.ref('customer'), permissions: ['cif:read'], load: () => import('./CustomerPage') },
  ],
})
