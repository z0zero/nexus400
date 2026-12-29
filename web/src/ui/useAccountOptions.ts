import { useState } from 'react'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import type { Account } from '@/data/contract'
import { useRead } from '@/data/query'
import { isTransactional } from './posting/checks'
import { useCombobox } from './useCombobox'

/** Search text for the accounts query: digits for a number, words for a name. */
export function searchText(text: string): string {
  const trimmed = text.trim()
  return /^[\d-]+$/.test(trimmed) ? digitsOnly(trimmed) : trimmed
}

/** A name leads to its first match. A number is an entry of its own, and an open prompt waits for a choice. */
export const namingOf = (text: string, all: boolean, fetching: boolean) => (all || !/\p{L}/u.test(text) ? undefined : fetching ? 'WAITING' : 'READY')

/** The account an entry stands for. Web and 5250 use the same query, so both show the same name and balance. */
export function useAccount(text: string) {
  const accountNo = digitsOnly(text)
  return useRead('accounts/{accountNo}', { accountNo }, { when: accountNo.length === 12 && /^[\d-\s]+$/.test(text) })
}

/** List behaviour shared by the web combobox and the 5250 prompt window. */
export function useAccountOptions(id: string, value: string, onChange: (text: string) => void, except?: string) {
  const [all, setAll] = useState(false)
  const list = useRead('accounts', { query: all ? '' : searchText(value), size: 50 }, { keepPrevious: true })
  const options = (list.data?.items ?? []).filter((account) => isTransactional(account) && account.accountNo !== digitsOnly(except ?? ''))
  const box = useCombobox<Account>({ id, options, onAccept: (account) => onChange(formatAccountNo(account.accountNo)), onPrompt: () => setAll(true), naming: namingOf(value, all, list.fetching) })
  const type = (text: string) => {
    setAll(false)
    box.type()
    onChange(text)
  }
  return { ...box, options, type, loading: list.fetching && !list.data }
}
