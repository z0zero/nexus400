import { useAccount } from './useAccountOptions'

/** Customer name behind an account number. Without permission or data the fallback stays, never an empty cell. */
export function AccountName({ accountNo, fallback }: { accountNo: string; fallback: string }) {
  const { data } = useAccount(accountNo)
  return data?.customerName ?? fallback
}
