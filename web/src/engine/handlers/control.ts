/** Finance, reconciliation, risk and parameter operations. */
import { branches, currencies, glAccounts } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { type DraftLine, onGl } from '../journal'
import { formatScaled, parseDecimal, parseScaled } from '../money'
import type { GlJournalLine } from '../payloads'
import { runReconciliation } from '../reconcile'
import type { Parameter } from '../types'
import { postingAmount } from '../validation'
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
export function parameterValue(parameter: Pick<Parameter, 'type'>, text: string): string {
  const invalid = (detail: string): never => reject('VALIDATION_FAILED', { field: 'value', detail })
  const decimal = parseDecimal(text)
  if (!decimal || decimal.units < 0n) return invalid('must be a number that is not negative')
  if (parameter.type === 'INTEGER') return decimal.scale === 0 && text.length <= 6 ? String(Number(text)) : invalid('must be a whole number up to 999999')
  if (parameter.type === 'MONEY_IDR') {
    if (decimal.scale > 18 || parseScaled(text, 18) % 10n ** 18n !== 0n) return invalid('must be whole rupiah')
    const value = parseScaled(text, 18) / 10n ** 16n
    return value <= 99999999999999n ? formatScaled(value, 2) : invalid('is above the supported range')
  }
  if (decimal.scale > 6) return invalid('must not have more than 6 decimals')
  const rate = parseScaled(text, 6)
  return rate <= 100_000_000n ? formatScaled(rate, 6) : invalid('must not exceed 100')
}

function decide(context: CommandContext, note: string): { by: string; at: string; note: string } {
  return { by: context.user.userId, at: context.now(), note }
}

export const controlHandlers: HandlerTable = {
  GL_JOURNAL: (context, payload) => {
    const lines = manualLines(payload.lines)
    const originBranch = originFor(context)
    return {
      originBranch,
      summary: `Manual GL journal, ${lines.length} lines: ${payload.narrative}`,
      authority: null,
      post: () => posted(postRequired(context, { txnCode: 'GLJ', originBranch, narrative: payload.narrative, lines })),
    }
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

