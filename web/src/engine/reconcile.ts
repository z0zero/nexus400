/** Reconciliation checks of SPEC section 9, always computed from the posted journal lines. */
import type { CommandContext } from './context'
import { openException } from './exceptions'
import { controlGl } from './accounts'
import { INTER_BRANCH_GL } from './catalog'
import { glBalances } from './journal'
import { type Minor, absolute, formatMoney, parseMoney } from './money'
import { expectedCash, openTills } from './tills'
import type { EngineState, ReconCheck, ReconRun } from './types'

type Balances = ReadonlyMap<string, Minor>
type Totals = Map<string, Minor>

function add(totals: Totals, key: string, amount: Minor): void {
  totals.set(key, (totals.get(key) ?? 0n) + amount)
}

/** Sum of absolute differences over the union of keys, with the first differing key as detail. */
function compare(code: string, expected: Balances, actual: Balances): ReconCheck {
  let difference = 0n
  let detail: string | null = null
  for (const key of [...new Set([...expected.keys(), ...actual.keys()])].sort()) {
    const gap = absolute((expected.get(key) ?? 0n) - (actual.get(key) ?? 0n))
    if (gap === 0n) continue
    difference += gap
    detail ??= `${key} differs by ${formatMoney(gap)}`
  }
  return { code, result: difference === 0n ? 'PASS' : 'FAIL', difference: formatMoney(difference), detail }
}

/** GL balances with one of the codes, sign turned so the natural side is positive. */
function glSide(gl: Balances, codes: readonly string[], sign: 1n | -1n): Totals {
  const side: Totals = new Map()
  for (const [key, balance] of gl) if (codes.includes(key.split('/')[1] ?? '')) side.set(key, balance * sign)
  return side
}

function trialBalance(gl: Balances): ReconCheck {
  const perCurrency: Totals = new Map()
  const perBranch: Totals = new Map()
  for (const [key, balance] of gl) {
    const [branch, , currency = ''] = key.split('/')
    add(perCurrency, currency, balance)
    add(perBranch, `${branch}/${currency}`, balance)
  }
  const none: Balances = new Map()
  const byCurrency = compare('TRIAL_BALANCE', perCurrency, none)
  return byCurrency.result === 'FAIL' ? byCurrency : compare('TRIAL_BALANCE', perBranch, none)
}

function interBranch(gl: Balances): ReconCheck {
  const net: Totals = new Map()
  for (const [key, balance] of glSide(gl, [INTER_BRANCH_GL], 1n)) add(net, key.split('/')[2] ?? '', balance)
  return compare('INTERBRANCH', net, new Map())
}

function subledger(state: EngineState, gl: Balances): ReconCheck {
  const books: Totals = new Map()
  for (const account of Object.values(state.accounts)) {
    const code = controlGl(account)
    const balance = parseMoney(account.ledgerBalance)
    add(books, `${account.branch}/${code}/${account.currency}`, code === '1200' ? balance : -balance)
  }
  return compare('SUBLEDGER', books, glSide(gl, ['1200', '2010', '2020', '2030'], 1n))
}

function till(state: EngineState, gl: Balances): ReconCheck {
  const positions: Totals = new Map()
  for (const item of openTills(state)) add(positions, `${item.branch}/1020/${item.currency}`, expectedCash(item))
  return compare('TILL', positions, glSide(gl, ['1020'], 1n))
}

function interestPayable(state: EngineState, gl: Balances): ReconCheck {
  const accrued: Totals = new Map()
  for (const account of Object.values(state.accounts)) add(accrued, `${account.branch}/2100/${account.currency}`, parseMoney(account.accruedPosted))
  return compare('INTEREST_PAYABLE', accrued, glSide(gl, ['2100'], -1n))
}

function loanInterest(state: EngineState, gl: Balances): ReconCheck {
  const due: Totals = new Map()
  for (const loan of Object.values(state.loans)) {
    const account = state.accounts[loan.accountNo]
    if (!account) continue
    for (const item of loan.instalments) if (item.status === 'DUE') add(due, `${account.branch}/1210/${account.currency}`, parseMoney(item.interest))
  }
  return compare('LOAN_INTEREST', due, glSide(gl, ['1210'], 1n))
}

function clearing(state: EngineState, gl: Balances): ReconCheck {
  const open: Totals = new Map()
  for (const order of Object.values(state.orders)) {
    if (order.status === 'SENT' || order.status === 'IN_DOUBT') add(open, '000/2310/IDR', parseMoney(order.amount))
  }
  return compare('CLEARING', open, glSide(gl, ['2310'], -1n))
}

function suspense(state: EngineState, gl: Balances): ReconCheck {
  const open: Totals = new Map()
  for (const item of Object.values(state.suspense)) if (item.status === 'OPEN') add(open, `000/2300/${item.currency}`, parseMoney(item.amount))
  return compare('SUSPENSE', open, glSide(gl, ['2300'], -1n))
}

export function reconciliationChecks(state: EngineState): ReconCheck[] {
  const gl = glBalances(state)
  return [
    trialBalance(gl), interBranch(gl), subledger(state, gl), till(state, gl),
    interestPayable(state, gl), loanInterest(state, gl), clearing(state, gl), suspense(state, gl),
  ]
}

/** Stores the run and opens one exception per failed check and business date. */
export function runReconciliation(context: CommandContext, triggeredBy: string): ReconRun {
  const { state, work } = context
  const checks = reconciliationChecks(state)
  const number = state.sequences.recon + 1
  const run: ReconRun = {
    reconId: `RC${number}`,
    businessDate: state.day.businessDate,
    runAt: context.now(),
    triggeredBy,
    overall: checks.every((check) => check.result === 'PASS') ? 'PASS' : 'FAIL',
    checks,
  }
  work.patch(state.sequences, { recon: number })
  work.put(state.reconRuns, run.reconId, run)
  for (const check of checks) {
    const known = Object.values(state.exceptions).some((item) => item.type === check.code && item.businessDate === run.businessDate)
    if (check.result === 'PASS' || known) continue
    openException(context, { type: check.code, branch: null, amount: check.difference, currency: null, sourceRef: run.reconId, detail: check.detail ?? check.code })
  }
  return run
}
