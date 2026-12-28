import { area } from '@/app/area'
import { common } from '@/i18n/common.id'
import { nav } from '@/i18n/nav.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [
    { option: 42, code: 'NXRUL01', path: '/rules', title: nav.ref('rules'), permissions: [], load: () => import('./RulesPage') },
    { code: 'NXRUL02', path: '/rules/:rule', title: common.ref('rule'), permissions: [], load: () => import('./RulePage') },
  ],
})
