import { matchPath, type RouteParams } from '@/lib/router'
import type { Area, Group, PageRoute } from './area'
import accounts from '@/pages/accounts/area'
import admin from '@/pages/admin/area'
import approvals from '@/pages/approvals/area'
import architecture from '@/pages/architecture/area'
import audit from '@/pages/audit/area'
import batch from '@/pages/batch/area'
import customers from '@/pages/customers/area'
import daysheet from '@/pages/daysheet/area'
import deposits from '@/pages/deposits/area'
import fx from '@/pages/fx/area'
import journal from '@/pages/journal/area'
import lab from '@/pages/lab/area'
import ledger from '@/pages/ledger/area'
import loans from '@/pages/loans/area'
import parity from '@/pages/parity/area'
import payments from '@/pages/payments/area'
import reconciliation from '@/pages/reconciliation/area'
import reports from '@/pages/reports/area'
import risk from '@/pages/risk/area'
import rules from '@/pages/rules/area'
import terminal from '@/pages/terminal/area'
import till from '@/pages/till/area'
import tours from '@/pages/tours/area'
import transfer from '@/pages/transfer/area'

/** Every page of the product. Areas change their own entry; this list stays as it is. */
export const AREAS: readonly Area[] = [
  daysheet, transfer, till, customers, accounts, approvals,
  payments, deposits, loans, fx,
  journal, ledger, reports, reconciliation,
  batch, risk, audit, admin,
  terminal, parity, rules, architecture, lab,
  tours,
]

export const ROUTES: readonly PageRoute[] = AREAS.flatMap(({ routes }) => routes)

export interface MenuOption {
  option: number
  route: PageRoute
  group: Group
}

/** Menu of finished pages in option order. */
export const MENU: readonly MenuOption[] = AREAS.filter(({ ready }) => ready)
  .flatMap(({ group, routes }) => routes.flatMap((route) => (route.option === undefined ? [] : [{ option: route.option, route, group }])))
  .sort((left, right) => left.option - right.option)

export function findRoute(path: string): { route: PageRoute; params: RouteParams } | undefined {
  for (const route of ROUTES) {
    const params = matchPath(route.path, path)
    if (params) return { route, params }
  }
  return undefined
}

/** The menu option a page belongs to. A detail page has none of its own, so it keeps the first list of its area marked. */
export function optionOf(route: PageRoute): number | undefined {
  return route.option ?? AREAS.find(({ routes }) => routes.includes(route))?.routes.find(({ option }) => option !== undefined)?.option
}
