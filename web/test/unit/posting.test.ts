import { describe, expect, it } from 'vitest'
import { completeLines } from '@/data/posting'
import { toCsv } from '@/lib/csv'
import { addDays, addMonths, daysBetween, isIsoDate } from '@/lib/dates'
import { divideHalfUp, fromScaled, toMoney, toScaled } from '@/lib/exact'

describe('inter-branch lines', () => {
  const debit = { branch: '001', gl: '2010', accountNo: '001400000001', currency: 'IDR', drCr: 'D', amount: '1500000.00' } as const
  const credit = { branch: '002', gl: '2010', accountNo: '002400000001', currency: 'IDR', drCr: 'C', amount: '1500000.00' } as const

  it('leaves a posting inside one branch as it is', () => {
    expect(completeLines([debit, { ...credit, branch: '001' }])).toHaveLength(2)
  })

  it('balances every branch and currency on its own', () => {
    const dollar = { ...debit, currency: 'USD', amount: '100.00' } as const
    const lines = completeLines([debit, credit, dollar, { ...dollar, branch: '000', gl: '1300', accountNo: undefined, drCr: 'C' }])
    expect(lines.slice(4).map(({ branch, gl, currency, drCr, amount }) => [branch, gl, currency, drCr, amount])).toEqual([
      ['000', '1900', 'USD', 'D', '100.00'],
      ['001', '1900', 'IDR', 'C', '1500000.00'],
      ['001', '1900', 'USD', 'C', '100.00'],
      ['002', '1900', 'IDR', 'D', '1500000.00'],
    ])
    expect(lines.map(({ lineNo }) => lineNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('drops lines without an amount', () => {
    expect(completeLines([debit, { ...credit, branch: '001' }, { ...debit, gl: '4030', amount: '0.00' }])).toHaveLength(2)
  })
})

describe('exact calculation', () => {
  it('keeps six decimals and rounds half away from zero', () => {
    expect(toScaled('16650.000000', 6)).toBe(16_650_000_000n)
    expect(fromScaled(16_650_500_000n, 6)).toBe('16650.500000')
    expect([divideHalfUp(5n, 2n), divideHalfUp(4n, 3n), divideHalfUp(-5n, 2n)]).toEqual([3n, 1n, -3n])
    expect(toMoney(1n, 2n, 'IDR')).toBe('1.00')
    expect(toMoney(1n, 3n, 'USD')).toBe('0.33')
  })
})

describe('dates', () => {
  it('counts days and clamps months', () => {
    expect(daysBetween('2026-01-02', '2026-01-30')).toBe(28)
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28')
    expect([isIsoDate('2026-02-29'), isIsoDate('2028-02-29'), isIsoDate('30-01-2026')]).toEqual([false, true, false])
  })
})

describe('CSV', () => {
  it('quotes what needs it and never lets a text become a formula', () => {
    expect(toCsv([['Account', 'Amount, IDR'], ['=1+1', '-250.00'], ['a "b"', '']])).toBe('Account,"Amount, IDR"\r\n\'=1+1,-250.00\r\n"a ""b""",\r\n')
  })
})
