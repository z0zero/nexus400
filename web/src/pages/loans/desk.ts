import { desks } from '@/data/desk'
import { EMPTY_APPLICATION, type Application } from './rules'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isApplication = (value: unknown): value is Application => isRecord(value) && ['settlement', 'principal', 'term'].every((field) => typeof value[field] === 'string')

export interface Collecting {
  from: string
}
const isCollecting = (value: unknown): value is Collecting => isRecord(value) && typeof value.from === 'string'

export const applicationDesk = desks('loans.apply', EMPTY_APPLICATION, isApplication)
export const repaymentDesk = desks<Collecting>('loans.repay', { from: '' }, isCollecting)
export const payoffDesk = desks<Collecting>('loans.payoff', { from: '' }, isCollecting)
