import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

const form = (name: 'ExternalTransferPage' | 'VirtualAccountPage' | 'BillPage' | 'QrisPage') => async () => ({ default: (await import('./PaymentPage'))[name] })
const post = ['payment:post'] as const
const read = ['journal:read'] as const

export default area({
  group: 'products',
  ready: true,
  routes: [
    { option: 10, code: 'NXPAY01', path: '/payments', title: nav.ref('payments'), permissions: ['payment:post', 'payroll:post', 'journal:read', 'recon:read'], load: () => import('./PaymentsPage') },
    { code: 'NXPAY02', path: '/payments/transfer', title: nav.ref('externalTransfer'), permissions: post, load: form('ExternalTransferPage') },
    { code: 'NXPAY03', path: '/payments/virtual-account', title: nav.ref('virtualAccountPayment'), permissions: post, load: form('VirtualAccountPage') },
    { code: 'NXPAY04', path: '/payments/bill', title: nav.ref('billPayment'), permissions: post, load: form('BillPage') },
    { code: 'NXPAY05', path: '/payments/qris', title: nav.ref('qrisPayment'), permissions: post, load: form('QrisPage') },
    { code: 'NXPAY06', path: '/payments/payroll', title: nav.ref('payroll'), permissions: ['payroll:post'], load: () => import('./PayrollPage') },
    { code: 'NXPAY07', path: '/payments/orders', title: nav.ref('paymentOrders'), permissions: read, load: () => import('./OrdersPage') },
    { code: 'NXPAY08', path: '/payments/orders/:orderId', title: nav.ref('paymentOrder'), permissions: read, load: () => import('./OrderPage') },
    { code: 'NXPAY09', path: '/payments/incoming', title: nav.ref('incoming'), permissions: ['journal:read', 'recon:read'], load: () => import('./IncomingPage') },
    { code: 'NXPAY10', path: '/payments/incoming/:suspenseId', title: nav.ref('suspenseItem'), permissions: ['recon:read'], load: () => import('./SuspensePage') },
    { code: 'NXPAY11', path: '/payments/channels', title: nav.ref('channels'), permissions: read, load: () => import('./ChannelsPage') },
    { code: 'NXPAY12', path: '/payments/receipt/:reference', title: nav.ref('paymentReceipt'), permissions: read, load: () => import('./ReceiptPage') },
  ],
})
