import type { nav } from '@/i18n/nav.id'

type NavKey = Parameters<typeof nav.ref>[0]

export interface ReportInfo {
  id: 'balance' | 'income' | 'branch' | 'cash' | 'ageing' | 'day'
  code: string
  path: string
  title: NavKey
  permission: string
  group: 'finance' | 'branch' | 'items'
}

/** The reports in the order of the index. The router and the index read the same list. */
export const REPORTS: readonly ReportInfo[] = [
  { id: 'balance', code: 'NXRPT02', path: '/reports/balance-sheet', title: 'balanceSheet', permission: 'report:finance', group: 'finance' },
  { id: 'income', code: 'NXRPT03', path: '/reports/income-statement', title: 'incomeStatement', permission: 'report:finance', group: 'finance' },
  { id: 'branch', code: 'NXRPT04', path: '/reports/branch', title: 'branchReport', permission: 'report:branch', group: 'branch' },
  { id: 'cash', code: 'NXRPT05', path: '/reports/cash', title: 'cashReport', permission: 'report:branch', group: 'branch' },
  { id: 'ageing', code: 'NXRPT06', path: '/reports/ageing', title: 'ageingReport', permission: 'recon:read', group: 'items' },
  { id: 'day', code: 'NXRPT07', path: '/reports/day', title: 'dayReport', permission: 'journal:read', group: 'items' },
]

export const codeOf = (id: ReportInfo['id']): string => REPORTS.find((report) => report.id === id)!.code
