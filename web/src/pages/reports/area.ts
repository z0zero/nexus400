import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'
import { REPORTS } from './catalog'

const PAGES = {
  balance: () => import('./BalancePage'),
  income: () => import('./IncomePage'),
  branch: () => import('./BranchPage'),
  cash: () => import('./CashPage'),
  ageing: () => import('./AgeingPage'),
  day: () => import('./DayPage'),
}

export default area({
  group: 'books',
  ready: true,
  routes: [
    { option: 22, code: 'NXRPT01', path: '/reports', title: nav.ref('reports'), permissions: ['report:branch', 'report:finance'], load: () => import('./ReportsPage') },
    ...REPORTS.map(({ id, code, path, title, permission }) => ({ code, path, title: nav.ref(title), permissions: [permission], load: PAGES[id] })),
  ],
})
