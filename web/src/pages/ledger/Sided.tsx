import { useT } from '@/i18n/core'
import { ledger } from '@/i18n/ledger.id'
import { formatMoney, fromMinor, toMinor, type Decimal } from '@/lib/money'

/** A balance as bankers read it: the amount and its side, instead of a sign. */
export function useSided(): (value: Decimal, currency: string) => string {
  const t = useT(ledger)
  return (value, currency) => {
    const minor = toMinor(value)
    const amount = formatMoney(fromMinor(minor < 0n ? -minor : minor), currency)
    return minor === 0n ? amount : `${amount} ${t(minor > 0n ? 'side.D' : 'side.C')}`
  }
}

export function Sided({ value, currency }: { value: Decimal; currency: string }) {
  return useSided()(value, currency)
}
