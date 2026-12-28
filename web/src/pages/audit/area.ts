import { area } from '@/app/area'
import { audit } from '@/i18n/audit.id'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'operations',
  ready: true,
  routes: [
    { option: 32, code: 'NXAUD01', path: '/audit', title: nav.ref('audit'), permissions: ['audit:read'], load: () => import('./AuditPage') },
    { code: 'NXAUD02', path: '/audit/seals', title: audit.ref('seal'), permissions: ['audit:read'], load: () => import('./SealPage') },
  ],
})
