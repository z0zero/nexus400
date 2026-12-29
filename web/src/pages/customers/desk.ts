import { workDesks } from '@/ui/posting/useWork'
import type { RegistrationDraft } from './rules'

export const registrationDesk = workDesks<RegistrationDraft>('customers.new', { name: '', type: 'INDIVIDUAL', riskRating: 'LOW', email: '', phone: '', another: false })
