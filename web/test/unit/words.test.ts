import { expect, it } from 'vitest'

const files = import.meta.glob<Record<string, unknown>>('../../src/i18n/*.id.ts', { eager: true })
const dictionaries = Object.entries(files).flatMap(([file, exported]) => Object.values(exported).map((dictionary) => [file, dictionary as { en: Record<string, string>; id: Record<string, string> }] as const))
const texts = dictionaries.flatMap(([file, { en, id }]) => Object.keys(en).flatMap((key) => [[`${file} ${key}`, en[key]!], [`${file} ${key} id`, id[key]!]] as const))

it('names roles, never a permission, and never prints one from a value', () => {
  expect(texts.length).toBeGreaterThan(2000)
  expect(texts.filter(([, text]) => /\{permissions?\}|\b(?:gl|cif|account|cash|till|payment|payroll|suspense|deposit|loan|fx|batch|recon|risk|params|audit|journal|approval):[a-z]+\b/.test(text))).toEqual([])
})

it('uses the fixed Indonesian words', () => {
  const wrong = /khasanah|rekening virtual|\bposting\b|diposting|tanggal (?:kerja|bisnis)|\bform\b/i
  expect(texts.filter(([key, text]) => key.endsWith(' id') && wrong.test(text))).toEqual([])
})

it('calls one thing by one word in Indonesian', () => {
  // The status word of an order in doubt, the item of the error catalogue, and one sentence for the missing native run.
  const wrong = /diragukan|\bpos[ -](?:suspense|terbuka)|verifikasi native(?! belum dilakukan)/i
  expect(texts.filter(([key, text]) => key.endsWith(' id') && wrong.test(text))).toEqual([])
})

it('speaks of arrears only where an instalment is late', () => {
  const wordsOf = (area: string) => dictionaries.find(([file]) => file.endsWith(`/${area}.id.ts`))![1]
  const late = ['loans', 'reports'].flatMap((area) => {
    const { en, id } = wordsOf(area)
    // An instalment that falls due today is unpaid and not late, so these texts are read on that day as well.
    return Object.keys(en).filter((key) => /unpaid instalment|\bunpaid$|stays due/i.test(en[key]!) && /tunggak/i.test(id[key]!)).map((key) => `${area} ${key}: ${id[key]}`)
  })
  expect(late).toEqual([])
})

it('has no exclamation mark', () => {
  expect(texts.filter(([, text]) => text.includes('!'))).toEqual([])
})
