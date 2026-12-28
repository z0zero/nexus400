import { useEffect, useState } from 'react'
import { approverRolesOf, authorityOf } from '@/data/catalog'
import { useBank } from '@/data/context'
import type { Account } from '@/data/contract'
import { createDesks } from '@/data/desk'
import type { IntentPhase } from '@/data/intent'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useTaxRule } from '@/data/tax'
import { useDesk } from '@/data/useDesk'
import { common } from '@/i18n/common.id'
import { useLanguage, useT, useText } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { errorText } from '@/i18n/errors'
import { intentMessage } from '@/i18n/intentMessage'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { digitsOnly, formatAccountNo, formatDate } from '@/lib/format'
import { add, compare, formatDecimal, formatMoneyWithSymbol, isZero, parseAmount } from '@/lib/money'
import { navigate, useLocation } from '@/lib/router'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Button, ButtonRow } from '@/ui/Button'
import { Choice } from '@/ui/Choice'
import { Dialog } from '@/ui/Dialog'
import { EffectBlock, EffectNote } from '@/ui/EffectBlock'
import { Entries } from '@/ui/Entries'
import { ErrorSummary } from '@/ui/ErrorSummary'
import { Facts } from '@/ui/Facts'
import { FieldRow, FormGrid, Select } from '@/ui/Field'
import { FormSheet } from '@/ui/FormSheet'
import { Identifier } from '@/ui/Identifier'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { Position } from '@/ui/Position'
import { Page } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'
import { usePreviewEntries } from '@/ui/usePreviewEntries'
import { DEPOSIT_PRODUCTS, depositProduct, INSTRUCTIONS, isInstruction, needsApproval, outcomeOf, placementLines, postsOn, sourceProblem, termOf, yieldOf, type Instruction } from './rules'
import styles from './Deposits.module.css'

const FORM = 'place-deposit'
const FIELD = { from: 'deposit-from', amount: 'deposit-amount' } as const
const EMPTY = { from: '', product: 'TD-03M', amount: '', instruction: 'ROLLOVER_PRINCIPAL' }
const deskOf = createDesks('deposits.new', EMPTY)

interface Problem {
  field: string
  text: string
}

export default function NewDepositPage() {
  const t = useT(deposits)
  const word = useT(common)
  const text = useText()
  const name = useNames()
  const language = useLanguage()
  const toEntries = usePreviewEntries()
  const { client } = useBank()
  const { user } = useSession()
  const { query } = useLocation()
  const { draft, intent, change: write, clear } = useDesk(deskOf)
  const [problems, setProblems] = useState<readonly Problem[]>([])
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)
  const { data: from } = useAccount(draft.from)
  const { data: day } = useRead('system/business-day', {})
  const taxRule = useTaxRule()
  const { phase } = intent
  const sending = phase.at === 'SENDING'
  const reviewing = phase.at === 'REVIEW' || sending
  const readOnly = intent.locked || reviewing

  // An account page links here with its number. An open outcome keeps its own entries.
  const wanted = query.get('from')
  useEffect(() => {
    if (wanted && digitsOnly(deskOf(user?.userId ?? '').draft.get().from) !== wanted) write({ from: formatAccountNo(wanted) })
    // Only the address decides. Typing another number afterwards must not be undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])

  const change = (next: Partial<typeof EMPTY>) => {
    if (readOnly) return
    write(next)
    const touched = Object.keys(next).map((field) => FIELD[field as keyof typeof FIELD])
    setProblems((current) => current.filter(({ field }) => !touched.includes(field as (typeof touched)[number])))
  }

  const product = depositProduct(draft.product) ?? DEPOSIT_PRODUCTS[0]!
  const instruction: Instruction = isInstruction(draft.instruction) ? draft.instruction : 'PAYOUT'
  const parsed = parseAmount(draft.amount, 'IDR')
  const amount = parsed.ok && !isZero(parsed.value) ? parsed.value : undefined
  const enough = amount !== undefined && compare(amount, product.minPlacement) >= 0
  const term = day && termOf(day.businessDate, product.termMonths)
  const earned = enough && term && taxRule ? yieldOf(amount, product.rate, term.days, taxRule) : undefined
  const source = from && sourceProblem(from) === undefined ? from : undefined
  const lines = enough && source ? toEntries(placementLines(source, amount, { name: t('new.account'), detail: t('new.account.detail', { branch: name('branch', source.branch) }) })) : []

  const authority = authorityOf(user?.role ?? '', 'IDR')
  const second = needsApproval(amount ?? product.minPlacement, authority)
  const roles = approverRolesOf('TD_OPEN').map((role) => name('role', role)).join(', ')
  const limit = formatMoneyWithSymbol(authority, 'IDR')
  const decides = isZero(authority) ? t('new.noLimit', { roles }) : second ? t('new.double', { limit, roles }) : t('new.single', { limit })

  /** Checks that can be explained at a field before anything is sent. The bank repeats them and has the last word. */
  const check = (account: Account | undefined): Problem[] => {
    const number = draft.from.trim()
    const refusal = account && sourceProblem(account)
    const fromText = !number ? t('error.from.empty') : !account || refusal === 'ACCOUNT_NOT_FOUND' ? t('error.from.unknown', { number }) : refusal && text(errorText(refusal))
    const amountText = !parsed.ok
      ? word(`amount.${parsed.problem}`)
      : compare(parsed.value, product.minPlacement) < 0
        ? t('error.amount.minimum', { minimum: formatMoneyWithSymbol(product.minPlacement, 'IDR') })
        : account && !refusal && compare(account.availableBalance, parsed.value) < 0
          ? t('error.amount.funds', { amount: formatMoneyWithSymbol(account.availableBalance, 'IDR') })
          : undefined
    return [
      { field: FIELD.from, text: fromText },
      { field: FIELD.amount, text: amountText },
    ].flatMap(({ field, text: found }) => (found ? [{ field, text: found }] : []))
  }

  /** Reads the account again, because a balance on the screen can be minutes old. */
  const review = async () => {
    if (checking || readOnly) return
    setChecking(true)
    write({ amount: tidyAmount(draft.amount, 'IDR') })
    const accountNo = digitsOnly(draft.from)
    const account = accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }).catch(() => from) : undefined
    const found = check(account as Account | undefined)
    setProblems(found)
    setAttempt((count) => count + 1)
    setChecking(false)
    if (found.length === 0) intent.setPhase({ at: 'REVIEW' })
    else if (found.length === 1) document.getElementById(found[0]!.field)?.focus()
  }
  const settle = (after: IntentPhase) => {
    if (after.at !== 'DONE') return
    const { approvalId, reference, result } = after.result
    clear()
    navigate(approvalId ? `/approvals/${approvalId}` : `/deposits/${result?.accountNo ?? ''}?reference=${reference ?? ''}`)
  }
  const post = async () => {
    if (phase.at !== 'REVIEW' || !amount) return
    settle(await intent.send('TD_OPEN', { fromAccountNo: digitsOnly(draft.from), productCode: draft.product, amount, instruction }))
  }

  const [only] = problems
  usePageMessage(only ? { text: problems.length > 1 ? word('problem.title') : only.text, tone: 'fail' } : intentMessage(phase, text, { draft: t(lines.length > 0 ? 'new.ready' : 'new.message'), sending: t('new.sending') }))
  usePrimaryAction(phase.at === 'UNKNOWN' ? undefined : { label: t('new.review'), form: FORM, busy: checking || reviewing })
  const errorOf = (field: string) => problems.find((problem) => problem.field === field)?.text

  const value = amount && earned && (
    <Position
      stacked
      currency="IDR"
      terms={[
        { label: t('principal'), value: amount },
        { label: t('interest'), value: earned.gross, sign: '+' },
        { label: t('tax'), value: earned.tax, sign: '\u2212' },
      ]}
      total={{ label: t('value'), value: add(amount, earned.net) }}
    />
  )
  const facts = term && [
    { label: t('start'), value: formatDate(term.startDate, language) },
    { label: t('maturity'), value: `${formatDate(term.maturityDate, language)}, ${t('days', { days: term.days })}` },
    { label: t('maturity.posts'), value: postsOn(term.maturityDate) === term.maturityDate ? t('maturity.posts.same') : t('maturity.posts.later', { date: formatDate(postsOn(term.maturityDate), language) }) },
    { label: t('rate'), value: t('ratePerYear', { rate: formatDecimal(product.rate, 2) }) },
    taxRule && { label: t('tax.rule'), value: amount && compare(amount, taxRule.exemptUpTo) <= 0 ? t('tax.exempt', { limit: formatMoneyWithSymbol(taxRule.exemptUpTo, 'IDR') }) : t('tax.rate', { rate: formatDecimal(taxRule.ratePercent, 0) }) },
  ]
  const consequence = (option: Instruction): string => {
    if (!amount || !earned || !term) return t(`instruction.${option}.what`)
    const { paid, next } = outcomeOf({ principal: amount, maturityDate: term.maturityDate, productCode: product.code, rate: product.rate, termMonths: product.termMonths }, option, earned)
    return t(`instruction.${option}.with`, { paid: formatMoneyWithSymbol(paid, 'IDR'), principal: formatMoneyWithSymbol(next?.principal ?? '0.00', 'IDR') })
  }
  return (
    <Page title={t('new.title')} code="NXTDP02" sub={t('new.sub')}>
      <FormSheet
        id={FORM}
        onSubmit={() => void review()}
        outcome={!reviewing && <IntentOutcome intent={intent} onSettled={settle} />}
        effect={
          <>
            <EffectBlock title={t('new.value')}>
              {value || <p className="help">{t('new.waiting')}</p>}
              {facts && <Facts layout="pairs" items={facts} />}
            </EffectBlock>
            <Entries title={t('new.entries')} currency="IDR" lines={lines} waiting={t('new.entries.waiting')} />
            <EffectNote waits={second}>{decides}</EffectNote>
          </>
        }
      >
        <ErrorSummary attempt={attempt} errors={problems} />
        <FormGrid>
          <FieldRow id={FIELD.from} label={t('new.from')} error={errorOf(FIELD.from)} hint={<AccountEcho text={draft.from} />}>
            <AccountCombobox id={FIELD.from} hinted label={t('new.from')} invalid={errorOf(FIELD.from) !== undefined} readOnly={readOnly} value={draft.from} onChange={(next) => change({ from: next })} />
          </FieldRow>
          <FieldRow id="deposit-product" label={t('new.product')}>
            <Select id="deposit-product" disabled={readOnly} value={product.code} onChange={(event) => change({ product: event.target.value })}>
              {DEPOSIT_PRODUCTS.map(({ code, rate }) => (
                <option key={code} value={code}>
                  {t('new.product.option', { product: name('product', code), rate: formatDecimal(rate, 2) })}
                </option>
              ))}
            </Select>
          </FieldRow>
          <FieldRow id={FIELD.amount} label={t('new.amount')} error={errorOf(FIELD.amount)} hint={errorOf(FIELD.amount) ? undefined : draft.amount.trim() ? <AmountEcho text={draft.amount} currency="IDR" /> : t('new.amount.hint', { minimum: formatMoneyWithSymbol(product.minPlacement, 'IDR') })}>
            <MoneyInput id={FIELD.amount} hinted={!errorOf(FIELD.amount)} invalid={errorOf(FIELD.amount) !== undefined} readOnly={readOnly} currency="IDR" value={draft.amount} onChange={(next) => change({ amount: next })} />
          </FieldRow>
        </FormGrid>
        <div className={styles.choice}>
          <Choice id="deposit-instruction" label={t('new.instruction')} readOnly={readOnly} value={instruction} onChange={(next) => change({ instruction: next })} options={INSTRUCTIONS.map((option) => ({ value: option, label: t(`instruction.${option}`), detail: consequence(option) }))} />
        </div>
      </FormSheet>
      {reviewing && from && amount && earned && facts && (
        <Dialog
          title={t('new.review.title')}
          onClose={() => intent.setPhase({ at: 'DRAFT' })}
          locked={sending}
          flush
          footer={
            <ButtonRow>
              <Button look="primary" busy={sending} onClick={() => void post()}>
                {t(second ? 'new.submit' : 'new.post')}
              </Button>
              <Button aria-disabled={sending || undefined} onClick={() => !sending && intent.setPhase({ at: 'DRAFT' })}>
                {t('new.change')}
              </Button>
            </ButtonRow>
          }
        >
          <div className={styles.facts}>
            <Facts
              layout="pairs"
              items={[
                { label: t('new.from'), value: <>{from.customerName}, <Identifier value={from.accountNo} /></> },
                { label: t('new.product'), value: `${name('product', product.code)}, ${t('ratePerYear', { rate: formatDecimal(product.rate, 2) })}` },
                { label: t('principal'), value: <strong>{formatMoneyWithSymbol(amount, 'IDR')}</strong> },
                { label: t('interest'), value: formatMoneyWithSymbol(earned.gross, 'IDR') },
                { label: t('tax'), value: formatMoneyWithSymbol(earned.tax, 'IDR') },
                { label: t('maturity'), value: formatDate(term?.maturityDate ?? '', language) },
                { label: t('new.instruction'), value: <>{t(`instruction.${instruction}`)}. {consequence(instruction)}</> },
              ]}
            />
          </div>
          <Entries title={t('new.entries')} currency="IDR" lines={lines} />
          <div className={styles.effect} role="status">
            <EffectNote waits={second}>{sending ? t('new.sending') : decides}</EffectNote>
          </div>
        </Dialog>
      )}
    </Page>
  )
}
