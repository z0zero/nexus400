import { workDesks } from '@/ui/posting/useWork'
import { EMPTY_APPLICATION } from './rules'

export const applicationDesk = workDesks('loans.apply', EMPTY_APPLICATION)

/** Which account pays. There is one desk per person and loan. */
export const repaymentDesk = workDesks('loans.repay', { from: '' })
export const payoffDesk = workDesks('loans.payoff', { from: '' })
export type CollectingDesk = ReturnType<typeof repaymentDesk>
