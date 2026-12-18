import { describe, expect, it } from 'vitest'
import { journalCsv, unmapped, accountCodes } from '../lib/accounting'
import { setLiveRates, toUsd } from '../lib/money'

const entries = [
  { id: 'cabc12345678', date: new Date('2026-11-28'), debit: 'Salaries and wages', credit: 'Cash', amountUsd: 1234.5, memo: 'Payroll 2026-11' },
  { id: 'cdef87654321', date: new Date('2026-12-02'), debit: 'Professional services', credit: 'Cash', amountUsd: 99, memo: '=HYPERLINK("x"), Inc' },
]

describe('accounting export', () => {
  it('writes balanced QuickBooks journals', () => {
    const csv = journalCsv(entries, 'quickbooks', { Cash: '1000' }).trim().split('\r\n')
    expect(csv[0]).toBe('Journal No,Journal Date,Account,Debits,Credits,Description,Currency')
    expect(csv[1]).toBe('BF-12345678,11/28/2026,Salaries and wages,1234.50,,Payroll 2026-11,USD')
    expect(csv[2]).toBe('BF-12345678,11/28/2026,1000,,1234.50,Payroll 2026-11,USD')
    expect(csv).toHaveLength(5)
  })
  it('writes Xero journals that sum to zero and blocks spreadsheet formulas', () => {
    const csv = journalCsv(entries, 'xero').trim().split('\r\n')
    expect(csv[0]).toBe('*Narration,*Date,Description,*AccountCode,*TaxRate,*Amount')
    expect(csv[1].endsWith(',Tax Exempt,1234.50')).toBe(true)
    expect(csv[2].endsWith(',Tax Exempt,-1234.50')).toBe(true)
    expect(csv[3]).toContain(`"'=HYPERLINK(""x""), Inc"`)
  })
  it('lists accounts without a code and ignores a bad mapping', () => {
    expect(unmapped(entries, { Cash: '090' })).toEqual(['Professional services', 'Salaries and wages'])
    expect(accountCodes('not json')).toEqual({})
    expect(accountCodes('{"Cash":90}')).toEqual({ Cash: '90' })
  })
})

describe('exchange rates', () => {
  it('uses live rates and falls back to planning rates', () => {
    expect(toUsd(100, 'EUR')).toBe(108)
    setLiveRates({ EUR: 1.1 })
    expect(toUsd(100, 'EUR')).toBe(110)
    expect(toUsd(100, 'GBP')).toBe(127) // no live rate, planning rate
    expect(toUsd(100, 'usd')).toBe(100)
    setLiveRates({})
  })
})
