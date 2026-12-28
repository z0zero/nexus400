import txnCodes from '@contracts/catalog/txn-codes.json'
import type { BankClient } from '@/data/client'
import type { Journal, Schemas } from '@/data/contract'
import { add } from '@/lib/money'

export type RiskFlag = Schemas['RiskFlag']
export type RuleCode = Schemas['RiskRule']

/** Rules of section 10 of the contract, with the parameter that holds the limit of each. */
export const RULES: readonly { rule: RuleCode; parameter: string }[] = [
  { rule: 'R01_LARGE_CASH', parameter: 'risk.largeCash.idr' },
  { rule: 'R02_STRUCTURING', parameter: 'risk.largeCash.idr' },
  { rule: 'R03_VELOCITY', parameter: 'risk.velocity.count' },
  { rule: 'R04_REACTIVATED', parameter: 'risk.reactivated.idr' },
  { rule: 'R05_HIGH_RISK_CIF', parameter: 'risk.highRiskCif.idr' },
]

/** The one rule that counts journals. The others compare an amount in rupiah. */
export const countsJournals = (rule: RuleCode): boolean => rule === 'R03_VELOCITY'

const LARGEST_PAGE = 200
const sequenceOf = ({ reference }: Pick<Journal, 'reference'>): number => Number(reference.replace(/\D/g, ''))
const startedByCustomer = new Set(txnCodes.txnCodes.filter(({ customerInitiated }) => customerInitiated).map(({ code }) => code))

/** Cash journals of the same kind on every account of the customer: single ones are small, together they are not. */
async function splitCash(client: BankClient, flag: RiskFlag, flagged: Journal): Promise<readonly Journal[]> {
  const { items } = await client.read('accounts', { query: flag.cifNo ?? '', size: LARGEST_PAGE })
  const own = items.filter(({ cifNo }) => cifNo === flag.cifNo)
  const pages = await Promise.all(own.map(({ accountNo }) => client.read('journals', { accountNo, businessDate: flag.businessDate, txnCode: flagged.txnCode, size: LARGEST_PAGE })))
  return pages.flatMap((page) => page.items)
}

/** Debits the customer started on this account. A list row does not say which side the account is on, the lines do. */
async function customerDebits(client: BankClient, flag: RiskFlag): Promise<readonly Journal[]> {
  const accountNo = flag.accountNo ?? ''
  const { items } = await client.read('journals', { accountNo, businessDate: flag.businessDate, size: LARGEST_PAGE })
  const details = await Promise.all(items.filter(({ txnCode }) => startedByCustomer.has(txnCode)).map(({ reference }) => client.read('journals/{reference}', { reference })))
  return details.filter(({ lines }) => lines.some((line) => line.accountNo === accountNo && line.drCr === 'D'))
}

/** The journals that made the rule apply when the flagged one was posted. Later ones are left out. Newest first. */
export async function evidenceOf(client: BankClient, flag: RiskFlag): Promise<readonly Journal[]> {
  const flagged = await client.read('journals/{reference}', { reference: flag.reference })
  const counted = flag.rule === 'R02_STRUCTURING' ? await splitCash(client, flag, flagged) : countsJournals(flag.rule) ? await customerDebits(client, flag) : [flagged]
  return counted.filter((journal) => sequenceOf(journal) <= sequenceOf(flagged)).sort((left, right) => sequenceOf(right) - sequenceOf(left))
}

export const totalOf = (journals: readonly Journal[]): string => add('0.00', ...journals.map(({ amount }) => amount))
