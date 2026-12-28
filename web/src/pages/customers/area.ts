import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [
    { option: 4, code: 'NXCIF01', path: '/customers', title: nav.ref('customers'), permissions: ['cif:read'], load: () => import('./CustomersPage') },
    // Before the customer file, because the first matching address wins.
    { code: 'NXCIF03', path: '/customers/new', title: nav.ref('customerNew'), permissions: ['cif:write'], load: () => import('./RegisterPage') },
    { code: 'NXCIF02', path: '/customers/:cifNo', title: nav.ref('customer'), permissions: ['cif:read'], load: () => import('./CustomerPage') },
  ],
})
