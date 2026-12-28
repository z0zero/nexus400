import { area } from '@/app/area'
import { nav } from '@/i18n/nav.id'
import { rules } from '@/i18n/rules.id'

export default area({
  group: 'engineering',
  ready: true,
  routes: [
    { option: 42, code: 'NXRUL01', path: '/rules', title: nav.ref('rules'), permissions: [], load: () => import('./RulesPage') },
    { code: 'NXRUL02', path: '/rules/:rule', title: rules.ref('what'), permissions: [], load: () => import('./RulePage') },
  ],
})
