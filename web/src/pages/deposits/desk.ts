import { workDesks } from '@/ui/posting/useWork'
import type { PlacementDraft } from './rules'

export const placementDesk = workDesks<PlacementDraft>('deposits.new', { from: '', product: 'TD-03M', amount: '', instruction: 'ROLLOVER_PRINCIPAL' })
