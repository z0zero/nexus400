import { users } from '@contracts/fixtures/seed-core.json'
import type { ActingUser } from './client'

/** The synthetic staff that every sandbox starts with. The service identity of the channels is no person. */
export const SANDBOX_STAFF: readonly ActingUser[] = users.filter(({ role }) => role !== 'CHANNEL')
