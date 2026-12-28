import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [{ option: 40, code: 'NXMNU01', path: '/terminal', title: nav.ref('terminal'), permissions: [], load: () => import('./TerminalPage') }],
})
