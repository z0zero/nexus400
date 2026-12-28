import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { add, formatMoneyWithSymbol, subtract } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Button } from '@/ui/Button'
import { DenominationCount } from '@/ui/DenominationCount'
import { Entries } from '@/ui/Entries'
import { ErrorSummary } from '@/ui/ErrorSummary'
import { errorId, FieldRow, FormGrid, TextInput } from '@/ui/Field'
import { AmountEcho, MoneyInput } from '@/ui/MoneyInput'
import { PolicyNote } from '@/ui/posting/WorkPage'
import { COUNT_FIELD } from './rules'
import type { CashControls } from './useCash'
import styles from './Till.module.css'

export const WEB_FORM = 'cash-web'
export const webId = (field: string) => `${WEB_FORM}-${field}`

export function WebCash({ desk, twinned }: { desk: CashControls; twinned: boolean }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const { kind, work, open, amount, counted, lines, policy, help } = desk
  const { draft, change, errorOf, readOnly } = work
  const control = (field: string) => ({
    id: webId(field),
    invalid: errorOf(field) !== undefined,
    readOnly,
    twin: twinned && desk.view.era === '5250' && desk.field === field,
    onFocus: () => {
      desk.setField(field)
      desk.setEra('web')
    },
  })
  const countError = errorOf(COUNT_FIELD)
  return (
    <div className={styles.web}>
      <form
        id={WEB_FORM}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void work.review()
        }}
      >
        {desk.view.era === 'web' && <ErrorSummary attempt={work.attempt} errors={work.problems.map(({ field, text }) => ({ field: webId(field), text }))} />}
        <FormGrid>
          <FieldRow id={webId('account')} label={t(kind === 'deposit' ? 'to' : 'from')} error={errorOf('account')} hint={<AccountEcho text={draft.account} />}>
            <AccountCombobox {...control('account')} hinted label={t(kind === 'deposit' ? 'to' : 'from')} value={draft.account} onChange={(account) => change({ account })} />
          </FieldRow>
          <FieldRow id={webId('amount')} label={say(`${kind}.amount`)} error={errorOf('amount')} hint={errorOf('amount') ? undefined : <AmountEcho text={draft.amount} currency="IDR" />}>
            <MoneyInput {...control('amount')} hinted={!errorOf('amount')} currency="IDR" value={draft.amount} onChange={(next) => change({ amount: next })} />
          </FieldRow>
          <FieldRow id={webId('narrative')} label={t('receipt.description')} optional>
            <TextInput {...control('narrative')} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
          </FieldRow>
        </FormGrid>
        <fieldset className={styles.count}>
          <legend className={styles.countHead}>
            <span>{say(`${kind}.count`)}</span>
          </legend>
          {!readOnly && (
            <Button className={styles.countHelp} onClick={help.run} disabled={kind === 'withdrawal' && !amount}>
              {help.label}
            </Button>
          )}
          <DenominationCount
            id={webId('pieces')}
            pieces={draft.pieces}
            onChange={(pieces) => change({ pieces })}
            readOnly={readOnly}
            invalid={countError !== undefined}
            expected={amount}
            twin={twinned && desk.view.era === '5250' && desk.field?.startsWith('pieces-') ? Number(desk.field.slice(7)) : undefined}
            onFocus={(note) => control(`pieces-${note}`).onFocus()}
          />
          {countError && (
            <p className={styles.countError} id={errorId(webId('pieces'))}>
              <span className="visually-hidden">{word('errorPrefix')}: </span>
              {countError}
            </p>
          )}
        </fieldset>
        {/* The visible button sits in the key bar. This one keeps Enter working where that bar is hidden. */}
        <button type="submit" className="visually-hidden" tabIndex={-1} aria-hidden="true">
          {word('key.enter')}
        </button>
      </form>
      <div className={styles.effect}>
        <Entries title={t('entries')} currency="IDR" lines={lines} waiting={t('entries.waiting')} />
        {amount && open && (
          <dl className={styles.tillEffect}>
            <div>
              <dt>{say('cash.now')}</dt>
              <dd>{formatMoneyWithSymbol(open.expectedAmount, 'IDR')}</dd>
            </div>
            <div>
              <dt>{say('cash.after')}</dt>
              <dd>{formatMoneyWithSymbol((kind === 'deposit' ? add : subtract)(open.expectedAmount, amount), 'IDR')}</dd>
            </div>
          </dl>
        )}
        {amount && lines.length > 0 && <PolicyNote policy={policy} />}
        <p className="visually-hidden" role="status">
          {amount && counted === amount ? say('count.matches') : ''}
        </p>
      </div>
    </div>
  )
}
