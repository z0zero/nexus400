// @vitest-environment node
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { divideHalfUp, formatMoney, formatScaled, parseDecimal, parseMoney, parseScaled, roundAccrual, roundToPosting } from '@/engine/money'

describe('money', () => {
  it.each([[5n, 2n, 3n], [-5n, 2n, -3n], [5n, -2n, -3n], [4n, 3n, 1n], [-4n, 3n, -1n], [1n, 2n, 1n], [-1n, 2n, -1n], [149n, 100n, 1n], [150n, 100n, 2n], [0n, 7n, 0n]])('rounds %s / %s half away from zero to %s', (n, d, expected) => {
    expect(divideHalfUp(n, d)).toBe(expected)
  })

  it('refuses a zero divisor', () => expect(() => divideHalfUp(1n, 0n)).toThrow(RangeError))

  it.each([['0', 0n], ['12.5', 1250n], ['250000.00', 25000000n], ['-0.01', -1n], ['7.500', 750n], ['999999999999.99', 99999999999999n]])('parses %s', (text, units) => {
    expect(parseMoney(text)).toBe(units)
  })

  it.each(['', '1.', '.5', '1,000', '1e3', '+1', ' 1', '0x10', '1.2.3', 'NaN'])('does not read %j as a decimal', (text) => {
    expect(parseDecimal(text)).toBeNull()
    expect(() => parseMoney(text)).toThrow(RangeError)
  })

  it('refuses digits it would have to drop', () => expect(() => parseMoney('1.001')).toThrow('More than 2 decimals'))

  it.each([[0n, '0.00'], [5n, '0.05'], [-5n, '-0.05'], [123456n, '1234.56'], [-100n, '-1.00']])('formats %s as %s', (units, text) => expect(formatMoney(units)).toBe(text))

  it('rounds to the posting scale of the currency', () => {
    expect(roundToPosting(5n, 10n, 0)).toBe(100n) // 0.5 becomes Rp 1
    expect(roundToPosting(49n, 100n, 0)).toBe(0n)
    expect(roundToPosting(1005n, 100000n, 2)).toBe(1n) // 0.01005 becomes 0.01
    expect(roundAccrual(24931506849n, 0)).toBe(2493200n)
    expect(roundAccrual(6164n, 2)).toBe(1n)
    expect(roundAccrual(4999n, 2)).toBe(0n)
  })

  it('formats and parses back without loss at any scale', async () => {
    await fc.assert(fc.property(fc.bigInt({ min: -(10n ** 21n), max: 10n ** 21n }), fc.integer({ min: 0, max: 12 }), (value, scale) => {
      expect(parseScaled(formatScaled(value, scale), scale)).toBe(value)
    }))
  })

  it('never rounds further than half a unit', async () => {
    await fc.assert(fc.property(fc.bigInt({ min: -(10n ** 24n), max: 10n ** 24n }), fc.bigInt({ min: 1n, max: 10n ** 12n }), (n, d) => {
      const error = 2n * (divideHalfUp(n, d) * d - n)
      expect(error <= d && error >= -d).toBe(true)
      expect(divideHalfUp(-n, d)).toBe(-divideHalfUp(n, d))
    }))
  })
})
