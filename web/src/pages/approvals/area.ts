import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'branch',
  ready: true,
  routes: [
    // Everyone who may read journals sees their own requests. Deciding needs approval:decide.
    { option: 6, code: 'NXAPR01', path: '/approvals', title: nav.ref('approvals'), permissions: ['approval:read', 'journal:read'], load: () => import('./ApprovalsPage') },
    { code: 'NXAPR02', path: '/approvals/:approvalId', title: nav.ref('approval'), permissions: ['approval:read', 'journal:read'], load: () => import('./ApprovalPage') },
  ],
})
