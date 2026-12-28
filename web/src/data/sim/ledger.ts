import * as queries from '@/engine/queries'
import type { DataOf, Schemas } from '../contract'
import { needs, type SimReads } from './reads'
import { found, pageOf, pageOfRecords, shapeOf } from './shape'

const ledgerLineShape = shapeOf<Schemas['GlLedgerLine']>({
  reference: 'reference',
  lineNo: 'line_no',
  txnCode: 'txn_code',
  businessDate: 'business_date',
  postedAt: 'posted_at',
  branch: 'branch_code',
  accountNo: 'account_no',
  narrative: 'narrative',
  drCr: 'dr_cr',
  amount: 'amount',
  balance: 'balance',
})

export const ledgerReads: SimReads<'gl/accounts' | 'gl/trial-balance' | 'gl/ledger/{gl}' | 'reports/balance-sheet' | 'reports/income-statement' | 'reports/branch-cash' | 'reports/deposit-maturity' | 'reports/loan-portfolio'> = {
  'gl/accounts': { access: needs('gl:read'), run: (_, paging) => pageOf(queries.chartOfAccounts(), paging) },
  'gl/trial-balance': { access: needs('gl:read'), run: ({ state }, scope) => queries.trialBalance(state, scope) as DataOf<'gl/trial-balance'> },
  'gl/ledger/{gl}': {
    access: needs('gl:read'),
    run: ({ state }, { gl, page, size, ...filter }) => {
      const { items, ...ledger } = found(queries.glLedger(state, gl, filter), 'NOT_FOUND')
      return { ...ledger, ...pageOfRecords(ledgerLineShape, items, { page, size }) } as DataOf<'gl/ledger/{gl}'>
    },
  },
  'reports/balance-sheet': { access: needs('report:finance'), run: ({ state }, scope) => queries.balanceSheet(state, scope) as DataOf<'reports/balance-sheet'> },
  'reports/income-statement': { access: needs('report:finance'), run: ({ state }, scope) => queries.incomeStatement(state, scope) as DataOf<'reports/income-statement'> },
  'reports/branch-cash': { access: needs('report:branch'), run: ({ state }, scope) => queries.branchCash(state, scope) as DataOf<'reports/branch-cash'> },
  'reports/deposit-maturity': { access: needs('report:branch'), run: ({ state }, scope) => queries.depositMaturity(state, scope) as DataOf<'reports/deposit-maturity'> },
  'reports/loan-portfolio': { access: needs('report:branch'), run: ({ state }, scope) => queries.loanPortfolio(state, scope) as DataOf<'reports/loan-portfolio'> },
}
