/** Outgoing orders without an answer from the rail. */
import { BASE_CURRENCY, HEAD_OFFICE, rail } from './catalog'
import { type ExceptionContext, openException } from './exceptions'
import type { PaymentOrder } from './types'

export const isUnresolved = (order: PaymentOrder): boolean => order.status === 'SENT' || order.status === 'IN_DOUBT'

export function leaveInDoubt(context: ExceptionContext, order: PaymentOrder, message: string): string {
  context.work.patch(order, { status: 'IN_DOUBT', adapterMessage: message })
  return openException(context, {
    type: 'RAIL_TIMEOUT', branch: HEAD_OFFICE, amount: order.amount, currency: BASE_CURRENCY, sourceRef: order.orderId,
    detail: `${rail(order.rail).name} did not confirm ${order.orderId}`,
  })
}

/** An order still SENT lost its answer. It becomes a visible doubt at engine start and at end of day. */
export function leaveUnansweredOrdersInDoubt(context: ExceptionContext): void {
  for (const order of Object.values(context.state.orders)) {
    if (order.status === 'SENT') leaveInDoubt(context, order, 'The answer was lost after the outgoing journal was committed')
  }
}
