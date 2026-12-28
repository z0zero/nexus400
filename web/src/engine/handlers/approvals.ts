/** Maker-checker: APPROVE runs the stored request again for its maker, REJECT closes it. */
import { approverRoles, operations, roleAuthority } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { findJournal } from '../journal'
import { type Minor, formatMoney, parseMoney } from '../money'
import type { Approval, EngineState } from '../types'
import { prepareOperation } from './index'
import { completed, isBranchScoped, isFinance, isManualJournal } from './shared'

/** The reversal of a manual GL journal belongs to FINANCE, every other reversal to the other roles. */
function mayDecide({ state, user }: CommandContext, approval: Approval): boolean {
  if (!approverRoles(approval.operation).includes(user.role)) return false
  return approval.operation !== 'REVERSAL' || isFinance(user) === isManualJournal(findJournal(state, String(approval.payload.reference)))
}

/** Authority over the requested amount, and over a higher one found when the checks run again. */
function requireAuthority(context: CommandContext, amount: Minor, currency: string): void {
  if (amount > roleAuthority(context.user.role, currency)) reject('AUTHORITY_INSUFFICIENT', { field: 'approvalId', detail: `${currency} ${formatMoney(amount)}` })
}

/** Someone other than the maker of the request who may not decide it either: the maker of the order or the owner of the till. */
function concernedUser(state: EngineState, { operation, payload, tillId }: Approval): string | undefined {
  if (operation === 'ORDER_RESOLVE') return state.orders[String(payload.orderId)]?.maker
  return operation === 'TILL_CLOSE' && tillId !== null ? state.tills[tillId]?.userId : undefined
}

function requireDecidable(context: CommandContext, approvalId: string): Approval {
  const approval = context.state.approvals[approvalId] ?? reject('APPROVAL_NOT_FOUND', { field: 'approvalId', detail: approvalId })
  if (approval.status !== 'PENDING') reject('APPROVAL_NOT_PENDING', { field: 'approvalId', detail: approval.status })
  const checker = context.user
  if (approval.maker === checker.userId) reject('SELF_APPROVAL_FORBIDDEN', { field: 'approvalId' })
  if (concernedUser(context.state, approval) === checker.userId) {
    reject('SELF_APPROVAL_FORBIDDEN', { field: 'approvalId', detail: `${approval.operation} concerns an order or till of ${checker.userId}` })
  }
  if (!mayDecide(context, approval)) reject('AUTHORITY_INSUFFICIENT', { field: 'approvalId', detail: `${checker.role} may not decide ${approval.operation}` })
  if (isBranchScoped(checker) && approval.originBranch !== checker.branch) reject('BRANCH_SCOPE', { field: 'approvalId', detail: approval.originBranch })
  return approval
}

export const approvalHandlers: HandlerTable = {
  APPROVE: (context, payload) => {
    const approval = requireDecidable(context, payload.approvalId)
    if (approval.amount !== null && approval.currency !== null) requireAuthority(context, parseMoney(approval.amount), approval.currency)
    const maker = context.state.users[approval.maker]
    if (!maker) throw new RangeError(`Maker ${approval.maker} is missing`)
    if (operations.get(approval.operation)?.financial && context.state.day.state !== 'OPEN') reject('BUSINESS_DAY_CLOSED', { detail: context.state.day.state })
    const makerContext: CommandContext = {
      ...context, operation: approval.operation, user: maker, checker: context.user.userId, channel: approval.channel, requestKey: approval.requestKey, approvalId: approval.approvalId,
      tillId: approval.tillId,
    }
    const prepared = prepareOperation(makerContext, approval.payload)
    if (prepared.authority) requireAuthority(context, prepared.authority.amount, prepared.authority.currency)
    return {
      originBranch: approval.originBranch,
      summary: `Approve ${approval.approvalId}: ${approval.summary}`,
      authority: null,
      post: () => {
        // The decision comes first, so its timestamp must not follow the posting it allows.
        const decidedAt = context.now()
        const effect = prepared.post()
        context.work.patch(approval, { status: 'APPROVED', checker: context.user.userId, decidedAt, reference: effect.journal?.reference ?? null })
        return { ...effect, result: { ...effect.result, approvalStatus: 'APPROVED', approvedOperation: approval.operation } }
      },
    }
  },

  REJECT: (context, payload) => {
    const approval = requireDecidable(context, payload.approvalId)
    return completed(approval.originBranch, `Reject ${approval.approvalId}`, () => {
      context.work.patch(approval, { status: 'REJECTED', checker: context.user.userId, decidedAt: context.now(), decisionReason: payload.reason })
      return { approvalStatus: 'REJECTED', rejectedOperation: approval.operation }
    })
  },
}
