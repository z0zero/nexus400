import { workDesks } from '@/ui/posting/useWork'
import type { DealDraft, RateDraft } from './rules'

export const dealDesk = workDesks<DealDraft>('fx.deal', { from: '', to: '', amount: '' })
export const rateDesk = workDesks<RateDraft>('fx.rate', { currency: '', rateDate: '', buy: '', mid: '', sell: '' })
