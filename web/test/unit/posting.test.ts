import { describe, expect, it } from 'vitest'
import { toCsv } from '@/lib/csv'
import { addDays, addMonths, daysBetween, isIsoDate } from '@/lib/dates'
import { divideHalfUp, fromScaled, toMoney, toScaled } from '@/lib/exact'
import { completeJournal, onAccount, onGl, reversed } from '@/ui/posting/lines'
import { lengthOf } from '@/ui/posting/ReasonField'
import { previewed } from '../support/lines'

const customer = (branch: string, currency: 'IDR' | 'USD' = 'IDR') => ({ accountNo: `${branch}400000001`, customerName: 'Dina Laras', branch, controlGl: '2010', currency })

describe('inter-branch lines', () => {
  const debit = onAccount(customer('001'), 'D', '1500000.00')

  it('leaves a posting inside one branch as it is', () => {
    expect(completeJournal([debit, onAccount(customer('001'), 'C', '1500000.00')])).toHaveLength(2)
  })

  it('balances every branch and currency on its own', () => {
    const lines = completeJournal([debit, onAccount(customer('002'), 'C', '1500000.00'), onAccount(customer('001', 'USD'), 'D', '100.00'), onGl('001', '1300', 'C', '100.00', 'USD')])
    expect(previewed(lines).slice(3)).toEqual(['C 000 1300 100.00 USD', 'D 000 1900 100.00 USD', 'C 001 1900 1500000.00', 'C 001 1900 100.00 USD', 'D 002 1900 1500000.00'])
  })

  it('drops lines without an amount', () => {
    expect(completeJournal([debit, onAccount(customer('001'), 'C', '1500000.00'), onGl('001', '4030', 'C', '0.00')])).toHaveLength(2)
  })

  it('exchanges debit and credit for a reversal', () => {
    expect(previewed(reversed([debit]))).toEqual(['C 001 2010 001400000001 1500000.00'])
  })
})

describe('reasons', () => {
  it('counts characters, not code units, after trimming', () => {
    expect([lengthOf('  Card lost '), lengthOf('\u{1F600}'.repeat(140))]).toEqual([9, 140])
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
