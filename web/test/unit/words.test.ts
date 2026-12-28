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

it('has no exclamation mark', () => {
  expect(texts.filter(([, text]) => text.includes('!'))).toEqual([])
})
