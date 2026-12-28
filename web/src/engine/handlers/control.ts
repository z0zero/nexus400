/** Finance, reconciliation, risk and parameter operations. */
import { BASE_CURRENCY, branches, currencies, glAccounts } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { type DraftLine, onGl } from '../journal'
import { formatScaled, parseDecimal, parseScaled } from '../money'
import type { GlJournalLine, Payloads } from '../payloads'
import { runReconciliation } from '../reconcile'
import type { FxRate, Parameter } from '../types'
import { postingAmount } from '../validation'
import { requireVaultCash } from '../vault'
import { completed, originFor, postRequired, posted } from './shared'

const COMPARE_SCALE = 40

function manualLines(lines: readonly GlJournalLine[]): DraftLine[] {
  lines.forEach((line, index) => {
    if (!branches.has(line.branch)) reject('VALIDATION_FAILED', { field: `lines[${index}].branch`, detail: 'unknown branch' })
    if (!currencies.has(line.currency)) reject('VALIDATION_FAILED', { field: `lines[${index}].currency`, detail: 'unknown currency' })
  })
  lines.forEach((line, index) => {
    if (!glAccounts.get(line.gl)?.manual) reject('GL_ACCOUNT_INVALID', { field: `lines[${index}].gl`, detail: line.gl })
  })
  const net = new Map<string, bigint>()
  for (const line of lines) {
    const amount = parseScaled(line.amount, COMPARE_SCALE)
    net.set(line.currency, (net.get(line.currency) ?? 0n) + (line.drCr === 'D' ? amount : -amount))
  }
  for (const [currency, difference] of net) {
    if (difference !== 0n) reject('UNBALANCED_JOURNAL', { field: 'lines', detail: `${currency} differs by ${formatScaled(difference, COMPARE_SCALE).replace(/(\.\d\d)0+$/, '$1')}` })
  }
  return lines.map((line, index) => onGl(line.branch, line.gl, line.currency, line.drCr, postingAmount(line.amount, line.currency, `lines[${index}].amount`)))
}

/** Checks the value against the parameter type and returns it in canonical form. */
export function parameterValue(parameter: Pick<Parameter, 'type' | 'min' | 'max'>, text: string): string {
  const invalid = (detail: string): never => reject('VALIDATION_FAILED', { field: 'value', detail })
  const decimal = parseDecimal(text)
  if (!decimal || text.startsWith('-')) return invalid('must be a number that is not negative')
  if (parameter.type === 'INTEGER') {
    const { min, max } = parameter
    if (!/^\d{1,9}$/.test(text)) return invalid('must be a whole number of at most 9 digits')
    if ((min !== null && Number(text) < min) || (max !== null && Number(text) > max)) return invalid(`must be from ${min ?? 0} to ${max ?? 'any'}`)
    return String(Number(text))
  }
  if (parameter.type === 'MONEY_IDR') {
    const unit = 10n ** BigInt(decimal.scale)
    if (decimal.units % unit !== 0n) return invalid('must be whole rupiah')
    const rupiah = decimal.units / unit
    return rupiah <= 999_999_999_999n ? formatScaled(rupiah * 100n, 2) : invalid('is above the supported range')
  }
  if (decimal.scale > 6) return invalid('must not have more than 6 decimals')
  const rate = parseScaled(text, 6)
  return rate <= 100_000_000n ? formatScaled(rate, 6) : invalid('must not exceed 100')
}

const RATE_SCALE = 6
/** Largest value of DECIMAL(15,6). */
const MAX_FX_RATE = 10n ** 15n - 1n

function fxRateOf(text: string, field: string): bigint {
  const decimal = text.startsWith('-') ? null : parseDecimal(text)
  const rate = decimal && decimal.scale <= RATE_SCALE ? parseScaled(text, RATE_SCALE) : 0n
  return rate > 0n && rate <= MAX_FX_RATE ? rate : reject('VALIDATION_FAILED', { field, detail: 'must be above zero with at most 6 decimals' })
}

function quotedRate({ state }: CommandContext, payload: Payloads['FX_RATE_SET']): FxRate {
  const { currency, rateDate } = payload
  if (currency === BASE_CURRENCY || !currencies.has(currency)) reject('VALIDATION_FAILED', { field: 'currency', detail: 'must be a known foreign currency' })
  if (rateDate > state.day.businessDate) reject('VALIDATION_FAILED', { field: 'rateDate', detail: `must not be after ${state.day.businessDate}` })
  const [buy, mid, sell] = [fxRateOf(payload.buy, 'buy'), fxRateOf(payload.mid, 'mid'), fxRateOf(payload.sell, 'sell')]
  if (buy > mid || mid > sell) reject('VALIDATION_FAILED', { field: 'mid', detail: 'must lie between buy and sell' })
  return { currency, rateDate, buy: formatScaled(buy, RATE_SCALE), mid: formatScaled(mid, RATE_SCALE), sell: formatScaled(sell, RATE_SCALE) }
}

function decide(context: CommandContext, note: string): { by: string; at: string; note: string } {
  return { by: context.user.userId, at: context.now(), note }
}

export const controlHandlers: HandlerTable = {
  GL_JOURNAL: (context, payload) => {
    const lines = manualLines(payload.lines)
    requireVaultCash(context.state, lines, 'lines')
    const originBranch = originFor(context)
    return {
      originBranch,
      summary: `Manual GL journal, ${lines.length} lines: ${payload.narrative}`,
      authority: null,
      post: () => posted(postRequired(context, { txnCode: 'GLJ', originBranch, narrative: payload.narrative, lines })),
    }
  },

  FX_RATE_SET: (context, payload) => {
    const rate = quotedRate(context, payload)
    return completed(originFor(context), `${rate.currency} rate for ${rate.rateDate}: ${rate.buy} / ${rate.mid} / ${rate.sell}`, () => {
      const known = context.state.fxRates.find((item) => item.currency === rate.currency && item.rateDate === rate.rateDate)
      if (known) context.work.patch(known, rate)
      else context.work.append(context.state.fxRates, rate)
      return { ...rate }
    })
  },

  RECONCILE: (context) =>
    completed(originFor(context), 'Reconciliation run', () => {
      const run = runReconciliation(context, context.user.userId)
      return { reconId: run.reconId, overall: run.overall, checks: run.checks.map(({ code, result, difference, detail }) => ({ check: code, result, difference, detail })) }
    }),

  EXCEPTION_RESOLVE: (context, payload) => {
    const item = context.state.exceptions[payload.exceptionId]
    if (!item || item.status !== 'OPEN') return reject('EXCEPTION_NOT_OPEN', { field: 'exceptionId', detail: payload.exceptionId })
    return completed(originFor(context), `Resolve exception ${item.exceptionId}`, () => {
      const { by, at, note } = decide(context, payload.note)
      context.work.patch(item, { status: 'RESOLVED', resolvedBy: by, resolvedAt: at, resolutionNote: note })
      return { exceptionId: item.exceptionId }
    })
  },

  RISK_DISPOSITION: (context, payload) => {
    const flag = context.state.riskFlags[payload.flagId]
    if (!flag || flag.status !== 'OPEN') return reject('RISK_FLAG_NOT_OPEN', { field: 'flagId', detail: payload.flagId })
    return completed(originFor(context), `Disposition of ${flag.flagId}: ${payload.disposition}`, () => {
      const { by, at, note } = decide(context, payload.note)
      context.work.patch(flag, { status: payload.disposition, disposedBy: by, disposedAt: at, note })
      return { flagId: flag.flagId, disposition: payload.disposition }
    })
  },

  PARAMETER_UPDATE: (context, payload) => {
    const parameter = context.state.parameters[payload.key]
    if (!parameter) return reject('VALIDATION_FAILED', { field: 'key', detail: 'unknown parameter' })
    const value = parameterValue(parameter, payload.value)
    return completed(originFor(context), `Change ${parameter.key} from ${parameter.value} to ${value}`, () => {
      context.work.patch(parameter, { value, updatedBy: context.user.userId, updatedAt: context.now() })
      return { key: parameter.key, value }
    })
  },
}

