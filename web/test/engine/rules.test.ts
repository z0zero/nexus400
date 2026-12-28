// @vitest-environment node
import { createHash } from 'node:crypto'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { product, tierRate } from '@/engine/catalog'
import { formatMoney, parseMoney, parseRate } from '@/engine/money'
import { accrualOf, percentOf, simpleInterest } from '@/engine/rules/interest'
import { annuityPayment, instalmentPlan, monthlyRate } from '@/engine/rules/loans'
import { sha256 } from '@/engine/sha256'

describe('interest rules', () => {
  it('accrues with multiplication before one division', () => {
    // 12500000 * 1.5 * 3 / 36500 = 1541.095890...
    expect(accrualOf(parseMoney('12500000.00'), parseRate('1.500000'), 3)).toBe(1541095890n)
    // 10000000 * 3.25 * 28 / 36500 = 24931.506849..., the accrual stored in the seed
    expect(accrualOf(parseMoney('10000000.00'), parseRate('3.250000'), 28)).toBe(24931506849n)
    expect(simpleInterest(parseMoney('1066185.00'), parseRate('5.000000'), 1, 0)).toBe(14600n) // 146.05...
    expect(percentOf(parseMoney('1541.00'), parseRate('20.000000'), 0)).toBe(30800n) // 308.2
  })

  it('applies the highest tier at or below the balance to the whole balance', () => {
    const savings = product('SAV-REG')
    expect(tierRate(savings, parseMoney('9999999.00'))).toBe(parseRate('0.5'))
    expect(tierRate(savings, parseMoney('10000000.00'))).toBe(parseRate('1.5'))
    expect(tierRate(savings, parseMoney('100000000.00'))).toBe(parseRate('2.25'))
  })
})

describe('loan rules', () => {
  it('reproduces the seeded loan', () => {
    const { payment, instalments } = instalmentPlan(parseMoney('12000000.00'), parseRate('12.000000'), 12, '2026-01-02')
    expect(formatMoney(payment)).toBe('1066185.00')
    expect(instalments[0]).toMatchObject({ dueDate: '2026-02-02', principal: '946185.00', interest: '120000.00' })
    expect(instalments[11]).toMatchObject({ dueDate: '2027-01-02', principal: '1055635.00', interest: '10556.00' })
  })

  it('divides evenly when the rate is zero', () => {
    expect(formatMoney(annuityPayment(parseMoney('1000000.00'), 0n, 3))).toBe('333333.00')
    expect(instalmentPlan(parseMoney('1000000.00'), 0n, 3, '2026-01-31').instalments.map((item) => `${item.dueDate} ${item.principal}`)).toEqual([
      '2026-02-28 333333.00', '2026-03-31 333333.00', '2026-04-30 333334.00',
    ])
  })

  it('repays exactly the principal for any terms in the product range', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1_000_000, max: 500_000_000 }), fc.integer({ min: 3, max: 60 }), fc.integer({ min: 1, max: 30_000_000 }), (rupiah, months, rate) => {
      const principal = BigInt(rupiah) * 100n
      const { payment, instalments } = instalmentPlan(principal, BigInt(rate), months, '2026-01-31')
      expect(instalments.reduce((total, item) => total + parseMoney(item.principal), 0n)).toBe(principal)
      expect(instalments.every((item) => parseMoney(item.principal) > 0n && parseMoney(item.interest) >= 0n)).toBe(true)
      for (const item of instalments.slice(0, -1)) expect(parseMoney(item.principal) + parseMoney(item.interest)).toBe(payment)
      expect(monthlyRate(BigInt(rate))).toBeGreaterThan(0n)
    }), { numRuns: 60 })
  })
})

describe('sha256', () => {
  it('matches the platform implementation', async () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    await fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (text) => {
      expect(sha256(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'))
    }))
  })
})
