import limits from '@contracts/catalog/limits.json'
import operations from '@contracts/catalog/operations.json'
import roles from '@contracts/catalog/roles.json'
import { compare, isZero, type Decimal } from '@/lib/money'

/** Read-only lookups in the shared catalogue. Screens never repeat a limit or a permission by hand. */
export const permissionsOf = (role: string): readonly string[] => roles.roles.find(({ code }) => code === role)?.permissions ?? []
/** Staff roles that hold one of the permissions. The service identity is no person, so it is left out. */
export const rolesWith = (...wanted: readonly string[]): readonly string[] => roles.roles.filter(({ code, permissions }) => code !== 'CHANNEL' && wanted.some((permission) => permissions.includes(permission))).map(({ code }) => code)
export const scopeOf = (role: string): string => roles.roles.find(({ code }) => code === role)?.scope ?? 'BRANCH'

/** Authority of a role for a currency. A role without an entry has none. */
export function authorityOf(role: string, currency: string): Decimal {
  const byRole = (limits.roleAuthority as Record<string, Record<string, Decimal>>)[currency]
  return byRole?.[role] ?? '0.00'
}

export const approverRolesOf = (operation: string): readonly string[] => (operations.approverRoles as Record<string, readonly string[]>)[operation] ?? []
/** Roles that may approve a request of this amount. SPEC section 4: the authority of the checker has to cover it when the request has one. */
export const approversFor = (operation: string, amount?: Decimal | null, currency = 'IDR'): readonly string[] =>
  approverRolesOf(operation).filter((role) => !amount || compare(authorityOf(role, currency), amount) >= 0)
export const operationOf = (code: string) => operations.operations.find((operation) => operation.code === code)
/** False for a request that writes no journal: a change such as a restriction or a rate, and the closing of an account that has nothing to pay out. */
export const postsJournal = ({ operation, amount }: { operation: string; amount: Decimal | null }): boolean =>
  (operationOf(operation)?.txnCodes.length ?? 0) > 0 && (amount === null || !isZero(amount))
export const feeOf = (code: string, currency: string): Decimal => limits.fees.find((fee) => fee.code === code && fee.currency === currency)?.amount ?? '0.00'

/** Sum of till differences per business day that a role may close without a second person. */
export const tillDifferenceAuthorityOf = (role: string): Decimal => (limits.tillDifferenceAuthority as Record<string, Decimal>)[role] ?? '0.00'

export type RailCode = 'BIFAST' | 'SKNBI' | 'RTGS' | 'QRIS'
export const RAILS = limits.rails as readonly { rail: RailCode; name: string; settlementGl: string; minAmount: Decimal; maxAmount: Decimal; fee: Decimal }[]
export const railOf = (code: string) => RAILS.find(({ rail }) => rail === code)

/** Limit of a customer channel in rupiah. A staff channel has none. */
export const channelLimitOf = (channel: string, operation: string) => limits.channelLimits.find((limit) => limit.channel === channel && (limit.operation === '*' || limit.operation === operation))
/** Operations the service identity may send on a channel. */
export const operationsOn = (channel: string): readonly string[] => operations.operations.filter((operation) => (operation as { serviceChannels?: readonly string[] }).serviceChannels?.includes(channel)).map(({ code }) => code)
