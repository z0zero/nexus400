import { createContext, useContext } from 'react'
import type { BankClient } from './client'
import type { QueryCache } from './query'

export interface Bank {
  client: BankClient
  cache: QueryCache
}

export const BankContext = createContext<Bank | undefined>(undefined)

export function useBank(): Bank {
  const bank = useContext(BankContext)
  if (!bank) throw new Error('BankContext is missing')
  return bank
}
