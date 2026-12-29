import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { add, compare, formatMoney, formatMoneyWithSymbol, fromMinor, parseAmount, percentOf, shareOf, subtract, toMinor } from '@/lib/money'
import { amountInWords } from '@/lib/words'

const minor = fc.bigInt({ min: 0n, max: 999_999_999_999_99n })
const wholeRupiah = fc.bigInt({ min: 1n, max: 999_999_999_999n })

describe('money', () => {
  it.each([
    ['1250000.00', 'IDR', '1.250.000'],
    ['1250000.50', 'IDR', '1.250.000,50'],
    ['1250000.00', 'USD', '1.250.000,00'],
    ['0.00', 'IDR', '0'],
    ['-0.00', 'USD', '0,00'],
    ['-1234.50', 'SGD', '\u22121.234,50'],
    ['999.00', 'IDR', '999'],
    ['93000000000.00', 'IDR', '93.000.000.000'],
  ])('formats %s %s as %s', (value, currency, text) => {
    expect(formatMoney(value, currency)).toBe(text)
  })

  it('puts the symbol directly before the number', () => {
    expect(formatMoneyWithSymbol('500000.00', 'IDR')).toBe('Rp500.000')
    expect(formatMoneyWithSymbol('-500000.00', 'IDR')).toBe('\u2212Rp500.000')
  })

  it.each([
    ['500000', 'IDR', '500000.00'],
    ['500.000', 'IDR', '500000.00'],
    ['Rp 1.250.000', 'IDR', '1250000.00'],
    ['12,5', 'USD', '12.50'],
    ['1.250,75', 'USD', '1250.75'],
  ])('reads %s %s as %s', (text, currency, value) => {
    expect(parseAmount(text, currency)).toEqual({ ok: true, value })
  })

  it.each([
    ['', 'IDR', 'EMPTY'],
    ['500,000', 'IDR', 'FORMAT'],
    ['12.5', 'USD', 'FORMAT'],
    ['1.25.000', 'IDR', 'FORMAT'],
    ['-5', 'IDR', 'FORMAT'],
    ['5e6', 'IDR', 'FORMAT'],
    ['100,50', 'IDR', 'SCALE'],
    ['0', 'IDR', 'RANGE'],
  ])('refuses %j %s instead of guessing', (text, currency, problem) => {
    expect(parseAmount(text, currency)).toEqual({ ok: false, problem })
  })

  it('reads back exactly what it formats', async () => {
    await fc.assert(
      fc.property(wholeRupiah, (rupiah) => {
        const value = `${rupiah}.00`
        expect(parseAmount(formatMoney(value, 'IDR'), 'IDR')).toEqual({ ok: true, value })
      }),
    )
  })

  it('adds, subtracts and compares without losing a cent', async () => {
    await fc.assert(
      fc.property(minor, minor, (left, right) => {
        const [a, b] = [fromMinor(left), fromMinor(right)]
        expect(toMinor(add(a, b))).toBe(left + right)
        expect(toMinor(subtract(a, b))).toBe(left - right)
        expect(Math.sign(compare(a, b))).toBe(left > right ? 1 : left < right ? -1 : 0)
      }),
    )
    expect(add('0.10', '0.20')).toBe('0.30')
  })

  it('gives shares in whole percent', () => {
    expect(percentOf('1.00', '3.00')).toBe(33)
    expect(percentOf('0.00', '0.00')).toBe(0)
    expect(shareOf('219200.00', '242982261.00')).toBe('<1%')
    expect(shareOf('0.00', '10.00')).toBe('0%')
    expect(shareOf('1.00', '3.00')).toBe('33%')
  })

  it('writes amounts in words in both languages', () => {
    expect(amountInWords('500000.00', 'IDR', 'en')).toBe('five hundred thousand rupiah')
    expect(amountInWords('500000.00', 'IDR', 'id')).toBe('lima ratus ribu rupiah')
    expect(amountInWords('1100.00', 'IDR', 'id')).toBe('seribu seratus rupiah')
  })
})
