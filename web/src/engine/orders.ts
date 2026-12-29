/** Outgoing orders without an answer from the rail. */
import { BASE_CURRENCY, HEAD_OFFICE, rail } from './catalog'
import { type ExceptionContext, openException } from './exceptions'
import type { PaymentOrder } from './types'

export const isUnresolved = (order: PaymentOrder): boolean => order.status === 'SENT' || order.status === 'IN_DOUBT'

export function leaveInDoubt(context: ExceptionContext, order: PaymentOrder): string {
  context.work.patch(order, { status: 'IN_DOUBT' })
  return openException(context, {
    type: 'RAIL_TIMEOUT', branch: HEAD_OFFICE, amount: order.amount, currency: BASE_CURRENCY, sourceRef: order.orderId,
    detail: `${rail(order.rail).name} did not confirm ${order.orderId}`,
  })
}

/** An order still SENT lost its answer. The end of day turns it into a visible doubt. Returns how many there were. */
export function leaveUnansweredOrdersInDoubt(context: ExceptionContext): number {
  const unanswered = Object.values(context.state.orders).filter((order) => order.status === 'SENT')
  for (const order of unanswered) leaveInDoubt(context, order)
  return unanswered.length
}
