import { branches } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { nextNumber } from '../accounts'
import { reject } from '../errors'
import { completed } from './shared'

function requireOwnBranch(context: CommandContext, branch: string): void {
  if (branch !== context.user.branch) reject('BRANCH_SCOPE', { field: 'branch', detail: branch })
  if (!branches.has(branch)) reject('VALIDATION_FAILED', { field: 'branch', detail: 'unknown branch' })
}

export const customerHandlers: HandlerTable = {
  CIF_CREATE: (context, payload) => {
    requireOwnBranch(context, payload.branch)
    return completed(context.user.branch, `Customer file for ${payload.name}`, () => {
      const cifNo = nextNumber(context, payload.branch, 7)
      context.work.put(context.state.customers, cifNo, {
        cifNo,
        branch: payload.branch,
        name: payload.name,
        type: payload.type,
        riskRating: payload.riskRating,
        status: 'ACTIVE',
        email: payload.email ?? `cif${cifNo}@example.invalid`,
        phone: payload.phone ?? `SYN-${cifNo}`,
        openedOn: context.state.day.businessDate,
      })
      return { cifNo }
    })
  },

  CIF_UPDATE: (context, payload) => {
    const customer = context.state.customers[payload.cifNo] ?? reject('CUSTOMER_NOT_FOUND', { field: 'cifNo', detail: payload.cifNo })
    requireOwnBranch(context, customer.branch)
    const open = Object.values(context.state.accounts).find((account) => account.cifNo === customer.cifNo && account.status !== 'CLOSED')
    if (payload.status === 'INACTIVE' && open) reject('CUSTOMER_HAS_ACCOUNTS', { field: 'status', detail: open.accountNo })
    return completed(context.user.branch, `Update of customer file ${payload.cifNo}`, () => {
      const { name, riskRating, email, phone, status } = payload
      context.work.patch(customer, {
        ...(name === undefined ? {} : { name }),
        ...(riskRating === undefined ? {} : { riskRating }),
        ...(email === undefined ? {} : { email }),
        ...(phone === undefined ? {} : { phone }),
        ...(status === undefined ? {} : { status }),
      })
      return { cifNo: payload.cifNo }
    })
  },
}
