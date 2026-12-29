import type { Account, CustomerDetail, PayloadOf } from '@/data/contract'
import { customers } from '@/i18n/customers.id'
import { problemsOf, type Problem } from '@/ui/posting/checks'

export const RISKS = ['LOW', 'MEDIUM', 'HIGH'] as const
export type Risk = (typeof RISKS)[number]
export const TYPES = ['INDIVIDUAL', 'CORPORATE'] as const
export type CustomerType = (typeof TYPES)[number]

/** The fields of a file that can be typed. */
export interface Profile {
  name: string
  riskRating: Risk
  email: string
  phone: string
}

/** A name as it is searched and sent. A blank typed twice would hide the file from every later search. */
export const tidyName = (name: string): string => name.trim().replace(/\s+/g, ' ')

/** Two spellings of one name: capitals and repeated blanks do not make another person. */
export const sameName = (left: string, right: string): boolean => tidyName(left).toLowerCase() === tidyName(right).toLowerCase()

/** The bank stores what it gets, so a slip of the keyboard has to be caught here. */
export const emailFits = (email: string): boolean => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email.trim())

/** The invented form SYN-0010000001, or a number of 8 to 15 digits as international numbers have. */
export function phoneFits(phone: string): boolean {
  const text = phone.trim()
  if (/^SYN-\d{4,15}$/i.test(text)) return true
  const digits = text.replace(/\D/g, '').length
  return /^\+?\d[\d -]*\d$/.test(text) && digits >= 8 && digits <= 15
}

/** What is typed for a new file. */
export interface RegistrationDraft extends Omit<Profile, 'riskRating'> {
  type: string
  riskRating: string
  /** Confirmed: this is a different customer with the same name. */
  another: boolean
}

export type ProfileField = 'name' | 'another' | 'email' | 'phone'

/** What to correct. An existing file cannot go back to an empty address, because the bank ignores a blank field. */
export function profileProblems({ name, email, phone }: Pick<Profile, 'name' | 'email' | 'phone'>, { namesake, blankAllowed }: { namesake: boolean; blankAllowed: boolean }): readonly Problem<ProfileField>[] {
  const address = (field: 'email' | 'phone', text: string, fits: (text: string) => boolean) => (text.trim() ? !fits(text) && customers.ref(`error.${field}.format`) : !blankAllowed && customers.ref(`error.${field}.empty`)) || undefined
  return problemsOf<ProfileField>([
    ['name', name.trim() ? undefined : customers.ref('error.name.empty')],
    ['another', name.trim() && namesake ? customers.ref('error.name.same') : undefined],
    ['email', address('email', email, emailFits)],
    ['phone', address('phone', phone, phoneFits)],
  ])
}

export type Changes = Omit<PayloadOf<'CIF_UPDATE'>, 'cifNo'>

/** Only what differs from the file is sent, so a colleague's change of another field is not undone. */
export function changesOf(file: Pick<CustomerDetail, 'name' | 'riskRating' | 'email' | 'phone'>, profile: Profile): Changes {
  return {
    // A blank typed twice is no change either.
    ...(tidyName(profile.name) !== tidyName(file.name) && { name: tidyName(profile.name) }),
    ...(profile.riskRating !== file.riskRating && { riskRating: profile.riskRating }),
    ...(profile.email.trim() !== (file.email ?? '') && { email: profile.email.trim() }),
    ...(profile.phone.trim() !== (file.phone ?? '') && { phone: profile.phone.trim() }),
  }
}

/** Accounts of any kind that keep a customer file from becoming inactive. */
export const openAccounts = (accounts: readonly Account[]): Account[] => accounts.filter(({ status }) => status !== 'CLOSED')
