import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { formatMoney, formatMoneyWithSymbol, parseAmount } from '@/lib/money'
import { amountInWords } from '@/lib/words'
import { TextInput, type ControlProps } from './Field'

/** The amount as the system read it, in figures and in words, beside what was typed. */
export function AmountEcho({ text, currency }: { text: string; currency: string }) {
  const t = useT(common)
  const language = useLanguage()
  const parsed = parseAmount(text, currency)
  if (parsed.ok) return `${formatMoneyWithSymbol(parsed.value, currency)}, ${amountInWords(parsed.value, currency, language)}`
  return parsed.problem === 'EMPTY' ? '' : t(`amount.${parsed.problem}`)
}

/** Groups the digits once the person has finished typing. Text that is not an amount is left alone. */
export function tidyAmount(text: string, currency: string): string {
  const parsed = parseAmount(text, currency)
  return parsed.ok ? formatMoney(parsed.value, currency) : text
}

interface MoneyInputProps extends ControlProps {
  value: string
  currency: string
  onChange: (text: string) => void
  onFocus?: () => void
  readOnly?: boolean
}

export function MoneyInput({ value, currency, onChange, ...rest }: MoneyInputProps) {
  // Leaving the field is no change by itself. Otherwise the error of this field would vanish when the focus moves to the summary.
  const tidy = () => {
    const next = tidyAmount(value, currency)
    if (next !== value) onChange(next)
  }
  return <TextInput {...rest} numeric inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} onBlur={tidy} />
}
