import { workDesks } from '@/ui/posting/useWork'
import type { OpeningDraft } from './rules'

export const openingDesk = workDesks<OpeningDraft>('accounts.open', { customer: '', product: 'SAV-REG', currency: 'IDR' })
