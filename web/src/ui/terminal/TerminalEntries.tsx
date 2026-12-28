import { Fragment } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { terminal } from '@/i18n/terminal.id'
import { formatMoney } from '@/lib/money'
import { totalsOf, type EntryLine } from '../Entries'
import { useLinear } from './linear'
import { Output, Text } from './parts'

interface TerminalEntriesProps {
  /** Row of the heading. The lines and the total follow below it. */
  row: number
  currency: string
  lines: readonly EntryLine[]
}

const DEBIT = { col: 43, span: 18, end: true } as const
const CREDIT = { col: 62, span: 18, end: true } as const
const accountOf = ({ detail }: EntryLine) => detail?.split(',')[0]

/** Debit and credit lines as a subfile. Without columns every amount says which side it stands on. */
export function TerminalEntries({ row, currency, lines }: TerminalEntriesProps) {
  const t = useT(terminal)
  const word = useT(common)
  const linear = useLinear()
  const { debit, credit } = totalsOf(lines)
  const [debitTitle, creditTitle] = [`${word('debit')}, ${currency}`, `${word('credit')}, ${currency}`]
  const totalRow = row + 1 + lines.length
  if (linear) {
    return (
      <>
        <Text row={row} colour="wht" heading>
          {t('entries')}
        </Text>
        {lines.map((line, index) => (
          <Output key={line.id} row={row + 1 + index} label={`${line.drCr === 'D' ? debitTitle : creditTitle}: ${accountOf(line)}`}>
            {formatMoney(line.amount, currency)}
            {'  '}
            {line.name}
          </Output>
        ))}
        <Output row={totalRow} label={word('total')} colour="wht">
          {`${word('debit')} ${formatMoney(debit, currency)}  ${word('credit')} ${formatMoney(credit, currency)}`}
        </Output>
      </>
    )
  }
  return (
    <>
      <Text row={row} span={40} colour="wht">
        {t('entries')}
      </Text>
      <Text row={row} {...DEBIT} colour="wht">
        {debitTitle}
      </Text>
      <Text row={row} {...CREDIT} colour="wht">
        {creditTitle}
      </Text>
      {lines.map((line, index) => (
        <Fragment key={line.id}>
          <Text row={row + 1 + index} span={16}>
            {accountOf(line)}
          </Text>
          <Text row={row + 1 + index} col={19} span={24}>
            {line.name}
          </Text>
          <Text row={row + 1 + index} {...DEBIT} colour="trq">
            {line.drCr === 'D' ? formatMoney(line.amount, currency) : ''}
          </Text>
          <Text row={row + 1 + index} {...CREDIT} colour="trq">
            {line.drCr === 'C' ? formatMoney(line.amount, currency) : ''}
          </Text>
        </Fragment>
      ))}
      <Text row={totalRow} span={40} colour="wht">
        {word('total')}
      </Text>
      <Text row={totalRow} {...DEBIT} colour="wht">
        {formatMoney(debit, currency)}
      </Text>
      <Text row={totalRow} {...CREDIT} colour="wht">
        {formatMoney(credit, currency)}
      </Text>
    </>
  )
}
