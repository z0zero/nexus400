import type { Language } from '@/i18n/core'
import type { Decimal } from './money'

/** Amount in words, as printed on Indonesian bank slips. It makes a missing or extra zero visible. */
const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const EN_SCALES = ['', ' thousand', ' million', ' billion', ' trillion']
const ID_ONES = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']
const ID_SCALES = ['', ' ribu', ' juta', ' miliar', ' triliun']

const UNITS: Record<Language, Record<string, [string, string]>> = {
  en: { IDR: ['rupiah', 'sen'], USD: ['US dollars', 'cents'], SGD: ['Singapore dollars', 'cents'], EUR: ['euros', 'cents'] },
  id: { IDR: ['rupiah', 'sen'], USD: ['dolar AS', 'sen'], SGD: ['dolar Singapura', 'sen'], EUR: ['euro', 'sen'] },
}

function belowThousandEn(value: number): string {
  if (value >= 100) return `${EN_ONES[Math.floor(value / 100)]} hundred${value % 100 ? ` ${belowThousandEn(value % 100)}` : ''}`
  if (value >= 20) return `${EN_TENS[Math.floor(value / 10)]}${value % 10 ? `-${EN_ONES[value % 10]}` : ''}`
  return EN_ONES[value]!
}

function belowThousandId(value: number): string {
  const rest = (part: number) => (part ? ` ${belowThousandId(part)}` : '')
  if (value >= 200) return `${ID_ONES[Math.floor(value / 100)]} ratus${rest(value % 100)}`
  if (value >= 100) return `seratus${rest(value - 100)}`
  if (value >= 20) return `${ID_ONES[Math.floor(value / 10)]} puluh${rest(value % 10)}`
  if (value >= 12) return `${ID_ONES[value - 10]} belas`
  return ID_ONES[value]!
}

function wholeInWords(digits: string, language: Language): string {
  const groups: number[] = []
  for (let end = digits.length; end > 0; end -= 3) groups.push(Number(digits.slice(Math.max(0, end - 3), end)))
  const parts = groups
    .map((group, index) => {
      if (group === 0) return ''
      if (language === 'id') return group === 1 && index === 1 ? 'seribu' : belowThousandId(group) + ID_SCALES[index]
      return belowThousandEn(group) + EN_SCALES[index]
    })
    .filter(Boolean)
    .reverse()
  return parts.length > 0 ? parts.join(' ') : language === 'id' ? 'nol' : 'zero'
}

export function amountInWords(value: Decimal, currency: string, language: Language): string {
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.')
  const digits = whole.replace(/^0+(?=\d)/, '')
  if (digits.length > 15) return ''
  const [unit, small] = UNITS[language][currency] ?? [currency, '']
  const cents = Number(fraction.slice(0, 2).padEnd(2, '0'))
  const tail = cents && small ? ` ${language === 'id' ? belowThousandId(cents) : belowThousandEn(cents)} ${small}` : ''
  return `${wholeInWords(digits, language)} ${unit}${tail}`
}
