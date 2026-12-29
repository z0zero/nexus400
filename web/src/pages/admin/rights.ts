import operations from '@contracts/catalog/operations.json'
import roles from '@contracts/catalog/roles.json'
import { approverRolesOf, permissionsOf } from '@/data/catalog'
import type { Operation } from '@/data/contract'

/** People. The service identity of the channels has a role too, but nobody signs in with it. */
export const STAFF_ROLES: readonly string[] = roles.roles.filter((role) => !('service' in role)).map(({ code }) => code)

export type ApprovalRule = 'NEVER' | 'OVER_AUTHORITY' | 'ALWAYS' | 'TILL_DIFFERENCE'

export interface Right {
  operation: Operation
  rule: ApprovalRule
  /** Roles that may send the command. */
  makers: readonly string[]
  /** Roles that may approve it when somebody else sent it. */
  checkers: readonly string[]
}

const rightOf = (code: string): Right => {
  const operation = operations.operations.find((item) => item.code === code)!
  return {
    operation: operation.code as Operation,
    rule: operation.approval as ApprovalRule,
    makers: STAFF_ROLES.filter((role) => permissionsOf(role).includes(operation.permission)),
    checkers: operation.approval === 'NEVER' ? [] : approverRolesOf(code),
  }
}

/** Every operation of the catalogue once, in the order a branch meets them. A test keeps the list complete. */
export const RIGHTS = Object.entries({
  accounts: ['CIF_CREATE', 'CIF_UPDATE', 'ACCOUNT_OPEN', 'ACCOUNT_RESTRICT', 'ACCOUNT_REACTIVATE', 'ACCOUNT_CLOSE', 'HOLD_PLACE', 'HOLD_RELEASE', 'VA_OPEN', 'VA_CLOSE'],
  money: ['TILL_OPEN', 'TILL_CLOSE', 'CASH_DEPOSIT', 'CASH_WITHDRAWAL', 'TRANSFER_INTERNAL', 'REVERSAL', 'FX_DEAL'],
  payments: ['VA_PAYMENT', 'BILL_PAYMENT', 'QRIS_PAYMENT', 'EXTERNAL_TRANSFER', 'PAYROLL_BATCH', 'ORDER_RESOLVE', 'SUSPENSE_RESOLVE'],
  products: ['TD_OPEN', 'TD_INSTRUCTION', 'TD_BREAK', 'LOAN_ORIGINATE', 'LOAN_REPAY', 'LOAN_PAYOFF'],
  control: ['GL_JOURNAL', 'FX_RATE_SET', 'RECONCILE', 'EXCEPTION_RESOLVE', 'RISK_DISPOSITION', 'BATCH_RUN', 'PARAMETER_UPDATE', 'APPROVE', 'REJECT'],
} as const).map(([group, codes]) => ({ group: group as 'accounts' | 'money' | 'payments' | 'products' | 'control', rights: codes.map(rightOf) }))

/** Only the adapters of the channels may send these, so no role has them. */
export const CHANNEL_ONLY: readonly string[] = operations.operations.filter(({ permission }) => !STAFF_ROLES.some((role) => permissionsOf(role).includes(permission))).map(({ code }) => code)
