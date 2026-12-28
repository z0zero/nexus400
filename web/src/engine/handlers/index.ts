import type { CommandContext, HandlerTable, Prepared } from '../context'
import { accountHandlers } from './accounts'
import { approvalHandlers } from './approvals'
import { cashHandlers } from './cash'
import { controlHandlers } from './control'
import { customerHandlers } from './customers'
import { paymentHandlers } from './payments'
import { productHandlers } from './products'
import { railHandlers } from './rails'
import { reversalHandlers } from './reversal'
import { transferHandlers } from './transfers'

/** Every operation except BATCH_RUN, which commits step by step and has its own runner. */
export const handlers: HandlerTable = {
  ...customerHandlers,
  ...accountHandlers,
  ...cashHandlers,
  ...transferHandlers,
  ...reversalHandlers,
  ...paymentHandlers,
  ...railHandlers,
  ...productHandlers,
  ...controlHandlers,
  ...approvalHandlers,
}

/** Runs the checks of the operation. The payload was validated against the catalogue before. */
export function prepareOperation(context: CommandContext, payload: Readonly<Record<string, unknown>>): Prepared {
  const handler = handlers[context.operation as keyof HandlerTable] as ((context: CommandContext, payload: unknown) => Prepared) | undefined
  if (!handler) throw new RangeError(`No handler for ${context.operation}`)
  return handler(context, payload)
}
