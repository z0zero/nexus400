/** Typed access to the shared catalogue. The JSON files stay the only source of these values. */
import branchFile from '@contracts/catalog/branches.json'
import channelFile from '@contracts/catalog/channels.json'
import currencyFile from '@contracts/catalog/currencies.json'
import glFile from '@contracts/catalog/gl-accounts.json'
import limitFile from '@contracts/catalog/limits.json'
import operationFile from '@contracts/catalog/operations.json'
import parameterFile from '@contracts/catalog/parameters.json'
import productFile from '@contracts/catalog/products.json'
import roleFile from '@contracts/catalog/roles.json'
import txnFile from '@contracts/catalog/txn-codes.json'
import { type Minor, parseMoney, parseRate } from './money'

export type AccountKind = 'SAVINGS' | 'GIRO' | 'TERM_DEPOSIT' | 'LOAN'
export type GlClass = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE'
export type ApprovalPolicy = 'NEVER' | 'OVER_AUTHORITY' | 'ALWAYS' | 'TILL_DIFFERENCE'
export type Rail = 'BIFAST' | 'SKNBI' | 'RTGS' | 'QRIS'

export interface Product {
  readonly code: string
  readonly name: string
  readonly class: string
  readonly kind: AccountKind
  readonly controlGl: string
  readonly currencies: readonly string[]
  readonly minBalance?: string
  readonly monthlyFee?: string
  readonly inactiveAfterDays?: number
  readonly dormantAfterDays?: number
  readonly rateTiers?: readonly { readonly minBalance: string; readonly rate: string }[]
  readonly termMonths?: number
  readonly minPlacement?: string
  readonly rate?: string
  readonly minPrincipal?: string
  readonly maxPrincipal?: string
  readonly minTermMonths?: number
  readonly maxTermMonths?: number
  readonly penaltyRate?: string
  readonly provisionFeeRate?: string
}

export interface GlAccount {
  readonly code: string
  readonly name: string
  readonly class: GlClass
  readonly centralised: boolean
  readonly manual: boolean
  readonly control?: boolean
}

export interface OperationDefinition {
  readonly code: string
  readonly path: string
  readonly permission: string
  readonly financial: boolean
  readonly approval: ApprovalPolicy
  /** Channels on which the service identity may use the operation. Absent means staff only. */
  readonly serviceChannels?: readonly string[]
  readonly payload: Readonly<Record<string, string>>
}

export interface ParameterDefinition {
  readonly key: string
  readonly value: string
  readonly type: string
  readonly description: string
  /** Bounds of an INTEGER parameter. */
  readonly min?: number
  readonly max?: number
}

export interface Role {
  readonly code: string
  readonly name: string
  readonly scope: 'BRANCH' | 'BANK'
  readonly service?: boolean
  readonly permissions: readonly string[]
}

const byCode = <T extends { readonly code: string }>(items: readonly T[]): ReadonlyMap<string, T> =>
  new Map(items.map((item) => [item.code, item]))

export const branches = byCode(branchFile.branches)
export const channels = byCode(channelFile.channels)
export const currencies = byCode(currencyFile.currencies)
export const glAccounts = byCode(glFile.accounts as readonly GlAccount[])
export const operations = byCode(operationFile.operations as unknown as readonly OperationDefinition[])
export const products = byCode(productFile.products as readonly Product[])
export const roles = byCode(roleFile.roles as readonly Role[])
export const txnCodes = byCode(txnFile.txnCodes)
export const parameterDefaults: readonly ParameterDefinition[] = parameterFile.parameters
export const maxCommandAmount: Minor = parseMoney(currencyFile.maxCommandAmount)

export const HEAD_OFFICE = '000'
export const BASE_CURRENCY = 'IDR'
export const INTER_BRANCH_GL = '1900'

export function postingScale(currency: string): number {
  const found = currencies.get(currency)
  if (!found) throw new RangeError(`Unknown currency ${currency}`)
  return found.postingScale
}

export function product(code: string): Product {
  const found = products.get(code)
  if (!found) throw new RangeError(`Unknown product ${code}`)
  return found
}

export function approverRoles(operation: string): readonly string[] {
  return (operationFile.approverRoles as Readonly<Record<string, readonly string[]>>)[operation] ?? []
}

/** Authority of a role for a currency. A role without an entry has zero authority. */
export function roleAuthority(role: string, currency: string): Minor {
  const table = limitFile.roleAuthority as Readonly<Record<string, Readonly<Record<string, string>>>>
  return parseMoney(table[currency]?.[role] ?? '0.00')
}

/** Till differences of one day that a role may close without a second person. No entry means zero. */
export function tillDifferenceAuthority(role: string): Minor {
  return parseMoney((limitFile.tillDifferenceAuthority as Readonly<Record<string, string>>)[role] ?? '0.00')
}

export function fee(code: string, currency: string): Minor {
  const entry = limitFile.fees.find((item) => item.code === code && item.currency === currency)
  return parseMoney(entry?.amount ?? '0.00')
}

export function rail(code: Rail): { settlementGl: string; min: Minor; max: Minor; fee: Minor; name: string } {
  const entry = limitFile.rails.find((item) => item.rail === code)
  if (!entry) throw new RangeError(`Unknown rail ${code}`)
  return {
    settlementGl: entry.settlementGl,
    min: parseMoney(entry.minAmount),
    max: parseMoney(entry.maxAmount),
    fee: parseMoney(entry.fee),
    name: entry.name,
  }
}

/** The limit rule for a channel and currency, an exact operation before the wildcard. */
export function channelLimit(channel: string, operation: string, currency: string): { perTransaction: Minor; daily: Minor } | null {
  const candidates = limitFile.channelLimits.filter((rule) => rule.channel === channel && rule.currency === currency)
  const rule = candidates.find((item) => item.operation === operation) ?? candidates.find((item) => item.operation === '*')
  return rule ? { perTransaction: parseMoney(rule.perTransaction), daily: parseMoney(rule.daily) } : null
}

/** Highest tier whose minimum balance is at or below the balance. */
export function tierRate(item: Product, balance: Minor): bigint {
  let best = { minimum: -1n, rate: 0n }
  for (const tier of item.rateTiers ?? []) {
    const minimum = parseMoney(tier.minBalance)
    if (minimum <= balance && minimum > best.minimum) best = { minimum, rate: parseRate(tier.rate) }
  }
  return best.rate
}
