import limits from '@contracts/catalog/limits.json'
import operations from '@contracts/catalog/operations.json'
import roles from '@contracts/catalog/roles.json'
import type { Decimal } from '@/lib/money'

/** Read-only lookups in the shared catalogue. Screens never repeat a limit or a permission by hand. */
export const permissionsOf = (role: string): readonly string[] => roles.roles.find(({ code }) => code === role)?.permissions ?? []
export const scopeOf = (role: string): string => roles.roles.find(({ code }) => code === role)?.scope ?? 'BRANCH'

/** Authority of a role for a currency. A role without an entry has none. */
export function authorityOf(role: string, currency: string): Decimal {
  const byRole = (limits.roleAuthority as Record<string, Record<string, Decimal>>)[currency]
  return byRole?.[role] ?? '0.00'
}

export const approverRolesOf = (operation: string): readonly string[] => (operations.approverRoles as Record<string, readonly string[]>)[operation] ?? []
export const operationOf = (code: string) => operations.operations.find((operation) => operation.code === code)
export const feeOf = (code: string, currency: string): Decimal => limits.fees.find((fee) => fee.code === code && fee.currency === currency)?.amount ?? '0.00'
