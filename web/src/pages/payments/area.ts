import { area, planned } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'products',
  ready: false,
  routes: [{ option: 10, code: 'NXPAY01', path: '/payments', title: nav.ref('payments'), permissions: ['payment:post', 'payment:resolve', 'payroll:post'], load: planned }],
})
