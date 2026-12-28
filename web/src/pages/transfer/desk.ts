import { eraStores } from '@/ui/posting/eras'
import { prepare, workDesks } from '@/ui/posting/useWork'
import { EMPTY_DRAFT } from './rules'

export const transferDesk = workDesks('transfer', EMPTY_DRAFT)
export const transferEras = eraStores('transfer')

/** Starts a transfer from the page of an account or a customer. */
export function startTransferFrom(userId: string, account: string): void {
  prepare(transferDesk(userId), { from: account })
  transferEras().field.set('to')
}
