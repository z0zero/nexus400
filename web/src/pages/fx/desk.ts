import { desks } from '@/data/desk'
import type { DealDraft, RateDraft } from './rules'

const holds =
  <Draft>(...fields: readonly (keyof Draft & string)[]) =>
  (value: unknown): value is Draft =>
    typeof value === 'object' && value !== null && fields.every((field) => typeof (value as Record<string, unknown>)[field] === 'string')

export const dealDesk = desks<DealDraft>('fx.deal', { from: '', to: '', amount: '' }, holds('from', 'to', 'amount'))
export const rateDesk = desks<RateDraft>('fx.rate', { currency: '', rateDate: '', buy: '', mid: '', sell: '' }, holds('currency', 'rateDate', 'buy', 'mid', 'sell'))
